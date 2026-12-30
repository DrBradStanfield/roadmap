// Draws the App Store pictures and videos from app-store-shots.sh's captures and app-store-video.sh's recording.
import Foundation

setvbuf(stdout, nil, _IOLBF, 0)
let args = CommandLine.arguments
switch (args.dropFirst().first, args.count) {
case ("screenshots", 5): makeScreenshots(captures: args[2], out: args[3], icon: loadImage(args[4]))
case ("preview", 5): makePreview(raw: args[2], marks: Marks(args[3]), out: args[4])
case ("header", 6): makeHeaders(captures: args[2], raw: args[3], marks: Marks(args[4]), out: args[5])
default:
    print("usage: screenshots <captures> <out> <icon> | preview <raw.mp4> <marks> <out.mp4> | header <captures> <raw.mp4> <marks> <out>")
    exit(2)
}
