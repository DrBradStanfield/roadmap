import AppKit

struct Reading: Decodable { let metric: String; let displayValue: Double; let displayUnit: String }
struct Report: Decodable { let reportDate: String; let values: [Reading] }
let report = try! JSONDecoder().decode(Report.self, from: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1])))
let out = URL(fileURLWithPath: CommandLine.arguments[2])
let names = ["ldl": "LDL cholesterol", "hdl": "HDL cholesterol", "total_cholesterol": "Total cholesterol",
             "triglycerides": "Triglycerides", "apob": "Apolipoprotein B", "hba1c": "HbA1c"]
let parser = ISO8601DateFormatter()
parser.formatOptions = [.withFullDate]
let day = DateFormatter()
day.dateFormat = "d MMMM yyyy"
day.timeZone = TimeZone(identifier: "UTC")
let width = 1240, height = 1754 // A4 at 150 dpi
let ctx = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                    space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: true)
ctx.translateBy(x: 0, y: CGFloat(height))
ctx.scaleBy(x: 1, y: -1)
NSColor.white.setFill()
NSRect(x: 0, y: 0, width: width, height: height).fill()

func text(_ s: String, _ x: CGFloat, _ y: CGFloat, size: CGFloat, weight: NSFont.Weight = .regular,
          color: NSColor = .black, align: NSTextAlignment = .left, w: CGFloat = 0) {
    let style = NSMutableParagraphStyle()
    style.alignment = align
    let attrs: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: size, weight: weight),
                                                .foregroundColor: color, .paragraphStyle: style]
    let str = NSAttributedString(string: s, attributes: attrs)
    if w > 0 { str.draw(in: NSRect(x: x, y: y, width: w, height: size * 1.5)) } else { str.draw(at: NSPoint(x: x, y: y)) }
}
func line(_ y: CGFloat, _ color: NSColor = .lightGray, _ thick: CGFloat = 2) {
    color.setFill(); NSRect(x: 90, y: y, width: CGFloat(width) - 180, height: thick).fill()
}

let ink = NSColor(srgbRed: 0.10, green: 0.16, blue: 0.24, alpha: 1)
let grey = NSColor(srgbRed: 0.42, green: 0.45, blue: 0.50, alpha: 1)
let band = NSColor(srgbRed: 0.16, green: 0.33, blue: 0.55, alpha: 1)
band.setFill(); NSRect(x: 0, y: 0, width: width, height: 150).fill()
text("Example Pathology Laboratory", 90, 40, size: 44, weight: .bold, color: .white)
text("Example report  ·  fictional patient", 90, 98, size: 24, color: NSColor(white: 1, alpha: 0.85))

text("Patient", 90, 200, size: 24, color: grey); text("Sample Patient", 300, 200, size: 26, weight: .semibold, color: ink)
text("Sex", 90, 245, size: 24, color: grey); text("Female", 300, 245, size: 26, color: ink)
text("Collected", 700, 200, size: 24, color: grey); text(day.string(from: parser.date(from: report.reportDate)!), 880, 200, size: 26, weight: .semibold, color: ink)

line(310, ink, 3)

text("Test", 90, 340, size: 24, weight: .semibold, color: grey)
text("Result", 640, 340, size: 24, weight: .semibold, color: grey)
text("Units", 880, 340, size: 24, weight: .semibold, color: grey)
line(385)

var y: CGFloat = 420
for reading in report.values {
    text(names[reading.metric]!, 90, y, size: 32, color: ink)
    text(String(reading.displayValue.formatted()), 640, y, size: 32, weight: .semibold, color: ink)
    text(reading.displayUnit, 880, y + 2, size: 28, color: grey)
    y += 78
    line(y - 18, NSColor(white: 0.9, alpha: 1))
}
text("This report is an example made for the App Store. The patient and the results are invented.",
     90, CGFloat(height) - 110, size: 22, color: grey)

NSGraphicsContext.current = nil
let png = NSBitmapImageRep(cgImage: ctx.makeImage()!).representation(using: .png, properties: [:])!
try! png.write(to: out)
print("wrote", out.path)
