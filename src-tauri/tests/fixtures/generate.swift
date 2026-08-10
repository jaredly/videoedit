import AVFoundation
import CoreGraphics
import CoreMedia
import CoreVideo
import Foundation

enum FixtureError: Error {
    case cannotAddInput
    case cannotCreatePixelBuffer
    case cannotAppendFrame
    case writerFailed(String)
}

func writeFixture(
    to url: URL,
    fileType: AVFileType,
    preferredTransform: CGAffineTransform = .identity
) throws {
    try? FileManager.default.removeItem(at: url)
    let writer = try AVAssetWriter(outputURL: url, fileType: fileType)
    let input = AVAssetWriterInput(
        mediaType: .video,
        outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264,
            AVVideoWidthKey: 320,
            AVVideoHeightKey: 180,
        ]
    )
    input.transform = preferredTransform
    let adaptor = AVAssetWriterInputPixelBufferAdaptor(
        assetWriterInput: input,
        sourcePixelBufferAttributes: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
            kCVPixelBufferWidthKey as String: 320,
            kCVPixelBufferHeightKey as String: 180,
        ]
    )
    guard writer.canAdd(input) else { throw FixtureError.cannotAddInput }
    writer.add(input)
    writer.startWriting()
    writer.startSession(atSourceTime: .zero)

    for frame in 0..<120 {
        while !input.isReadyForMoreMediaData { Thread.sleep(forTimeInterval: 0.002) }
        var pixelBuffer: CVPixelBuffer?
        guard CVPixelBufferCreate(
            kCFAllocatorDefault,
            320,
            180,
            kCVPixelFormatType_32BGRA,
            nil,
            &pixelBuffer
        ) == kCVReturnSuccess, let pixelBuffer else {
            throw FixtureError.cannotCreatePixelBuffer
        }
        CVPixelBufferLockBaseAddress(pixelBuffer, [])
        let base = CVPixelBufferGetBaseAddress(pixelBuffer)!.assumingMemoryBound(to: UInt8.self)
        let rowBytes = CVPixelBufferGetBytesPerRow(pixelBuffer)
        let phase = frame / 30
        let colors: [(UInt8, UInt8, UInt8)] = [(42, 82, 218), (62, 168, 98), (218, 98, 42), (150, 78, 172)]
        let (red, green, blue) = colors[phase]
        for y in 0..<180 {
            let row = base.advanced(by: y * rowBytes)
            for x in 0..<320 {
                let pixel = row.advanced(by: x * 4)
                pixel[0] = blue
                pixel[1] = green
                pixel[2] = red
                pixel[3] = 255
            }
        }
        CVPixelBufferUnlockBaseAddress(pixelBuffer, [])
        guard adaptor.append(pixelBuffer, withPresentationTime: CMTime(value: Int64(frame), timescale: 30)) else {
            throw FixtureError.cannotAppendFrame
        }
    }

    input.markAsFinished()
    let semaphore = DispatchSemaphore(value: 0)
    writer.finishWriting { semaphore.signal() }
    semaphore.wait()
    guard writer.status == .completed else {
        throw FixtureError.writerFailed(writer.error?.localizedDescription ?? "unknown writer error")
    }
}

func writeTone(to url: URL) throws {
    try? FileManager.default.removeItem(at: url)
    let sampleRate = 44_100.0
    let format = AVAudioFormat(standardFormatWithSampleRate: sampleRate, channels: 1)!
    let file = try AVAudioFile(forWriting: url, settings: format.settings)
    let frameCount = AVAudioFrameCount(sampleRate * 4)
    let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frameCount)!
    buffer.frameLength = frameCount
    let samples = buffer.floatChannelData![0]
    let angularFrequency = 2.0 * Double.pi * 440.0 / sampleRate
    for frame in 0..<Int(frameCount) {
        let phase = angularFrequency * Double(frame)
        samples[frame] = Float(0.2 * sin(phase))
    }
    try file.write(from: buffer)
}

func combine(video videoURL: URL, audio audioURL: URL, output outputURL: URL) throws {
    try? FileManager.default.removeItem(at: outputURL)
    let video = AVURLAsset(url: videoURL)
    let audio = AVURLAsset(url: audioURL)
    let composition = AVMutableComposition()
    let duration = CMTime(seconds: 4, preferredTimescale: 600)
    let range = CMTimeRange(start: .zero, duration: duration)
    guard
        let sourceVideo = video.tracks(withMediaType: .video).first,
        let targetVideo = composition.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid),
        let sourceAudio = audio.tracks(withMediaType: .audio).first,
        let targetAudio = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)
    else { throw FixtureError.cannotAddInput }
    try targetVideo.insertTimeRange(range, of: sourceVideo, at: .zero)
    try targetAudio.insertTimeRange(range, of: sourceAudio, at: .zero)

    guard let exporter = AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetHighestQuality) else {
        throw FixtureError.writerFailed("cannot create fixture export session")
    }
    exporter.outputURL = outputURL
    exporter.outputFileType = .mp4
    let semaphore = DispatchSemaphore(value: 0)
    exporter.exportAsynchronously { semaphore.signal() }
    semaphore.wait()
    guard exporter.status == .completed else {
        throw FixtureError.writerFailed(exporter.error?.localizedDescription ?? "unknown export error")
    }
}

let directory = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
try writeFixture(to: directory.appendingPathComponent("color-bars.mp4"), fileType: .mp4)
try writeFixture(to: directory.appendingPathComponent("color-bars.mov"), fileType: .mov)
try writeFixture(
    to: directory.appendingPathComponent("color-bars-portrait.mp4"),
    fileType: .mp4,
    preferredTransform: CGAffineTransform(a: 0, b: 1, c: -1, d: 0, tx: 180, ty: 0)
)
let tone = directory.appendingPathComponent("tone.caf")
try writeTone(to: tone)
try combine(
    video: directory.appendingPathComponent("color-bars.mp4"),
    audio: tone,
    output: directory.appendingPathComponent("color-bars-audio.mp4")
)
try? FileManager.default.removeItem(at: tone)
