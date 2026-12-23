import Foundation

/// The v1 frame is `aspect` wide and 1 tall, with y increasing downwards.
/// Use `FigureScene.read(_:)` so tracks receive their phase windows.
struct FigureScene: Decodable, Equatable, Sendable {
    let aspect: Double
    /// Duration in seconds. Segment ends are fractions of the play in (0, 1].
    let duration: Double
    let segmentEnds: [Double]
    let layers: [Layer]

    /// Only read scenes validated by the signed engine. This reader checks only some values.
    static func read(_ data: Data) throws -> FigureScene {
        let decoder = JSONDecoder()
        decoder.userInfo[.scenePhases] = ScenePhases()
        return try decoder.decode(FigureScene.self, from: data)
    }

    struct Layer: Decodable, Equatable, Sendable {
        let name: String
        let shapes: [Shape]
        let opacity: Track<Double>?
        let fill: Fill?
        let stroke: Stroke?
        let clip: Outline?
        let transform: Transform?

        init(from decoder: Decoder) throws {
            let c = try strictContainer(decoder, ["name", "shapes", "opacity", "fill", "stroke", "clip", "transform"])
            name = try c.decode(String.self, forKey: "name")
            shapes = try capped(c.decode([Shape].self, forKey: "shapes"), 256, decoder)
            opacity = try c.decodeIfPresent(Track<Double>.self, forKey: "opacity")
            fill = try c.decodeIfPresent(Fill.self, forKey: "fill")
            stroke = try c.decodeIfPresent(Stroke.self, forKey: "stroke")
            clip = try c.decodeIfPresent(Outline.self, forKey: "clip")
            transform = try c.decodeIfPresent(Transform.self, forKey: "transform")
            try require(stroke?.trim == nil || (shapes.count == 1 && shapes[0].hasStart), decoder, "a trimmed layer is one path or line")
        }
    }

    enum Shape: Decodable, Equatable, Sendable {
        case path(Outline)
        case ellipse(center: Track<FigurePoint>, rx: Double, ry: Double)
        case line(from: Track<FigurePoint>, to: Track<FigurePoint>)
        /// Only paths and lines have an agreed trim start across renderers.
        var hasStart: Bool {
            switch self {
            case .path, .line: true
            case .ellipse, .rect: false
            }
        }

        /// Corner radius in frame units, clamped to half the shorter side.
        case rect(from: Track<FigurePoint>, to: Track<FigurePoint>, radius: Double)

        init(from decoder: Decoder) throws {
            switch try decoder.container(keyedBy: SceneField.self).decode(String.self, forKey: "kind") {
            case "path": self = .path(try Outline(from: decoder))
            case "ellipse":
                let c = try strictContainer(decoder, ["kind", "center", "rx", "ry"])
                let rx = try c.decode(Double.self, forKey: "rx"), ry = try c.decode(Double.self, forKey: "ry")
                try require(rx > 0 && ry > 0, decoder, "an ellipse has width and height")
                self = .ellipse(center: try c.decode(Track<FigurePoint>.self, forKey: "center"), rx: rx, ry: ry)
            case "line":
                let c = try strictContainer(decoder, ["kind", "from", "to"])
                self = .line(from: try c.decode(Track<FigurePoint>.self, forKey: "from"), to: try c.decode(Track<FigurePoint>.self, forKey: "to"))
            case "rect":
                let c = try strictContainer(decoder, ["kind", "from", "to", "radius"])
                let radius = try c.decode(Double.self, forKey: "radius")
                try require(radius > 0, decoder, "a rect has a radius")
                self = .rect(from: try c.decode(Track<FigurePoint>.self, forKey: "from"), to: try c.decode(Track<FigurePoint>.self, forKey: "to"),
                             radius: radius)
            case let kind: throw unreadable(decoder, "no shape \(kind)")
            }
        }
    }

    struct Outline: Decodable, Equatable, Sendable {
        let start: Track<FigurePoint>
        let segments: [Segment]
        let closed: Bool

        init(from decoder: Decoder) throws {
            let c = try strictContainer(decoder, ["kind", "start", "segments", "closed"])
            try require(try c.decode(String.self, forKey: "kind") == "path", decoder, "not a path")
            start = try c.decode(Track<FigurePoint>.self, forKey: "start")
            segments = try capped(c.decode([Segment].self, forKey: "segments"), 512, decoder)
            closed = try c.decode(Bool.self, forKey: "closed")
        }
    }

    enum Segment: Decodable, Equatable, Sendable {
        case line(to: Track<FigurePoint>)
        case quad(control: Track<FigurePoint>, to: Track<FigurePoint>)
        case cubic(first: Track<FigurePoint>, second: Track<FigurePoint>, to: Track<FigurePoint>)
        /// Line to arc start, then elliptical arc between parametric angles in degrees.
        case arc(center: Track<FigurePoint>, rx: Double, ry: Double, from: Track<Double>, to: Track<Double>)

        init(from decoder: Decoder) throws {
            let point = { (c: KeyedDecodingContainer<SceneField>, key: String) in try c.decode(Track<FigurePoint>.self, forKey: SceneField(key)) }
            switch try decoder.container(keyedBy: SceneField.self).decode(String.self, forKey: "kind") {
            case "line": self = .line(to: try point(try strictContainer(decoder, ["kind", "to"]), "to"))
            case "quad":
                let c = try strictContainer(decoder, ["kind", "control", "to"])
                self = .quad(control: try point(c, "control"), to: try point(c, "to"))
            case "cubic":
                let c = try strictContainer(decoder, ["kind", "first", "second", "to"])
                self = .cubic(first: try point(c, "first"), second: try point(c, "second"), to: try point(c, "to"))
            case "arc":
                let c = try strictContainer(decoder, ["kind", "center", "rx", "ry", "from", "to"])
                let rx = try c.decode(Double.self, forKey: "rx"), ry = try c.decode(Double.self, forKey: "ry")
                try require(rx > 0 && ry > 0, decoder, "an arc has width and height")
                self = .arc(center: try point(c, "center"), rx: rx, ry: ry, from: try c.decode(Track<Double>.self, forKey: "from"),
                            to: try c.decode(Track<Double>.self, forKey: "to"))
            case let kind: throw unreadable(decoder, "no segment \(kind)")
            }
        }
    }

    /// Palette colour name, or a linear/radial gradient in frame units.
    enum Fill: Decodable, Equatable, Sendable {
        case colour(String)
        case linear(from: FigurePoint, to: FigurePoint, stops: [Stop])
        /// Last stop colour is held beyond `radius`.
        case radial(center: FigurePoint, radius: Double, stops: [Stop])

        struct Stop: Decodable, Equatable, Sendable {
            let at: Double
            let colour: String
            /// 1 when absent.
            let opacity: Double?
            init(from decoder: Decoder) throws {
                let c = try strictContainer(decoder, ["at", "colour", "opacity"])
                at = try c.decode(Double.self, forKey: "at")
                colour = try c.decode(String.self, forKey: "colour")
                opacity = try c.decodeIfPresent(Double.self, forKey: "opacity")
            }
        }

        var stops: [Stop] {
            switch self {
            case .colour: []
            case .linear(_, _, let stops), .radial(_, _, let stops): stops
            }
        }

        init(from decoder: Decoder) throws {
            if let name = try? decoder.singleValueContainer().decode(String.self) { self = .colour(name); return }
            let kind = try decoder.container(keyedBy: SceneField.self).decode(String.self, forKey: "kind")
            switch kind {
            case "linear":
                let c = try strictContainer(decoder, ["kind", "from", "to", "stops"])
                self = .linear(from: try c.decode(FigurePoint.self, forKey: "from"), to: try c.decode(FigurePoint.self, forKey: "to"),
                               stops: try capped(c.decode([Stop].self, forKey: "stops"), 128, decoder))
            case "radial":
                let c = try strictContainer(decoder, ["kind", "center", "radius", "stops"])
                let radius = try c.decode(Double.self, forKey: "radius")
                try require(radius > 0, decoder, "a radial gradient has a radius")
                self = .radial(center: try c.decode(FigurePoint.self, forKey: "center"), radius: radius,
                               stops: try capped(c.decode([Stop].self, forKey: "stops"), 128, decoder))
            default: throw unreadable(decoder, "no such gradient")
            }
        }
    }

    /// Scale about the origin (default 1), rotate clockwise in degrees, then translate.
    struct Transform: Decodable, Equatable, Sendable {
        let translate: Track<FigurePoint>
        let rotate: Track<Double>
        let scale: Track<FigurePoint>?

        init(from decoder: Decoder) throws {
            let c = try strictContainer(decoder, ["translate", "rotate", "scale"])
            translate = try c.decode(Track<FigurePoint>.self, forKey: "translate")
            rotate = try c.decode(Track<Double>.self, forKey: "rotate")
            scale = try c.decodeIfPresent(Track<FigurePoint>.self, forKey: "scale")
        }
    }

    struct Stroke: Decodable, Equatable, Sendable {
        let colour: String
        let width: Double
        let round: Bool
        /// Fraction of the shape drawn from its start.
        let trim: Track<Double>?

        init(from decoder: Decoder) throws {
            let c = try strictContainer(decoder, ["colour", "width", "round", "trim"])
            colour = try c.decode(String.self, forKey: "colour")
            width = try c.decode(Double.self, forKey: "width")
            round = try c.decode(Bool.self, forKey: "round")
            trim = try c.decodeIfPresent(Track<Double>.self, forKey: "trim")
            try require(width > 0, decoder, "a stroke has width")
        }
    }

    init(from decoder: Decoder) throws {
        let c = try strictContainer(decoder, ["version", "aspect", "duration", "segmentEnds", "phases", "layers"])
        try require(try c.decode(Double.self, forKey: "version") == 1, decoder, "a later version")
        aspect = try c.decode(Double.self, forKey: "aspect")
        duration = try c.decode(Double.self, forKey: "duration")
        segmentEnds = try capped(c.decode([Double].self, forKey: "segmentEnds"), 32, decoder)
        // Decode phases before layers so each track can look up its phase window.
        let phases = try c.decodeIfPresent([String: FigurePhase].self, forKey: "phases") ?? [:]
        try require(phases.count <= 32, decoder, "more than 32 phases")
        (decoder.userInfo[.scenePhases] as? ScenePhases)?.windows = phases
        layers = try capped(c.decode([Layer].self, forKey: "layers"), 256, decoder)
        try require((0.25...4).contains(aspect) && (0.1...30).contains(duration), decoder, "a frame and a play")
        try require(segmentEnds.last == 1 && increasing(segmentEnds, after: 0), decoder, "segments end in order at 1")
    }

    var colourNames: Set<String> {
        Set(layers.flatMap { layer -> [String] in
            var names = layer.stroke.map { [$0.colour] } ?? []
            if case .colour(let name) = layer.fill { names.append(name) }
            return names + (layer.fill?.stops.map(\.colour) ?? [])
        })
    }
}

/// A point in frame units, sent as [x, y].
struct FigurePoint: Decodable, Equatable, Sendable {
    let x, y: Double

    init(x: Double, y: Double) { self.x = x; self.y = y }

    init(from decoder: Decoder) throws {
        var c = try decoder.unkeyedContainer()
        x = try c.decode(Double.self)
        y = try c.decode(Double.self)
        try require(c.isAtEnd, decoder, "a point has two numbers")
    }
}

protocol Mixable: Decodable, Equatable, Sendable {
    static func mix(_ start: Self, _ end: Self, _ f: Double) -> Self
}

extension Double: Mixable {
    static func mix(_ start: Double, _ end: Double, _ f: Double) -> Double { start + (end - start) * f }
}

extension FigurePoint: Mixable {
    static func mix(_ start: FigurePoint, _ end: FigurePoint, _ f: Double) -> FigurePoint {
        FigurePoint(x: .mix(start.x, end.x, f), y: .mix(start.y, end.y, f))
    }
}

/// Normalized play window [from, to] with smoothstep progress.
struct FigurePhase: Decodable, Equatable, Sendable {
    let from, to: Double

    init(from decoder: Decoder) throws {
        let c = try strictContainer(decoder, ["from", "to"])
        from = try c.decode(Double.self, forKey: "from")
        to = try c.decode(Double.self, forKey: "to")
        try require(0 <= from && from < to && to <= 1, decoder, "a phase inside the play")
    }

    func progress(_ t: Double) -> Double { FrameSpace.ease(t, from, to) }
}

final class ScenePhases: @unchecked Sendable {
    var windows: [String: FigurePhase] = [:]
}

extension CodingUserInfoKey {
    static let scenePhases = CodingUserInfoKey(rawValue: "scenePhases")!
}

enum Track<Value: Mixable>: Decodable, Equatable, Sendable {
    case fixed(Value)
    case keyed(easing: Easing, frames: [Frame], phase: FigurePhase?)

    enum Easing: String, Decodable, Sendable { case linear, smooth, hold }

    struct Frame: Decodable, Equatable, Sendable {
        let at: Double
        let value: Value
        init(from decoder: Decoder) throws {
            let c = try strictContainer(decoder, ["at", "value"])
            at = try c.decode(Double.self, forKey: "at")
            value = try c.decode(Value.self, forKey: "value")
        }
    }

    init(from decoder: Decoder) throws {
        if let value = try? decoder.singleValueContainer().decode(Value.self) { self = .fixed(value); return }
        let c = try strictContainer(decoder, ["easing", "frames", "phase"])
        let frames = try capped(c.decode([Frame].self, forKey: "frames"), 128, decoder)
        // Equal keyframe times would divide by zero.
        try require(frames.count >= 2 && frames.last!.at <= 1 && increasing(frames.map(\.at), after: -1) && frames[0].at >= 0,
                    decoder, "keyframes in order within the play")
        var phase: FigurePhase?
        if let name = try c.decodeIfPresent(String.self, forKey: "phase") {
            phase = (decoder.userInfo[.scenePhases] as? ScenePhases)?.windows[name]
            try require(phase != nil, decoder, "a phase the scene names")
        }
        self = .keyed(easing: try c.decode(Easing.self, forKey: "easing"), frames: frames, phase: phase)
    }

    /// Use phase progress when named. Hold the end values outside the frames.
    func at(_ play: Double) -> Value {
        switch self {
        case .fixed(let value): return value
        case .keyed(let easing, let frames, let phase):
            let t = phase?.progress(play) ?? play
            guard let i = frames.firstIndex(where: { $0.at > t }) else { return frames[frames.count - 1].value }
            if i == 0 || easing == .hold { return frames[max(0, i - 1)].value }
            let a = frames[i - 1], b = frames[i]
            let x = (t - a.at) / (b.at - a.at)
            return .mix(a.value, b.value, easing == .smooth ? x * x * (3 - 2 * x) : x)
        }
    }
}

struct SceneField: CodingKey, ExpressibleByStringLiteral {
    let stringValue: String
    var intValue: Int? { nil }
    init(_ name: String) { stringValue = name }
    init(stringLiteral name: String) { stringValue = name }
    init?(stringValue: String) { self.stringValue = stringValue }
    init?(intValue: Int) { nil }
}

private func strictContainer(_ decoder: Decoder, _ known: Set<String>) throws -> KeyedDecodingContainer<SceneField> {
    let c = try decoder.container(keyedBy: SceneField.self)
    if let extra = c.allKeys.first(where: { !known.contains($0.stringValue) }) { throw unreadable(decoder, "no field \(extra.stringValue)") }
    return c
}

private func increasing(_ values: [Double], after: Double) -> Bool {
    zip([after] + values, values).allSatisfy { $0 < $1 }
}

private func capped<T>(_ items: [T], _ cap: Int, _ decoder: Decoder) throws -> [T] {
    try require(items.count <= cap, decoder, "more than \(cap)")
    return items
}

private func require(_ ok: Bool, _ decoder: Decoder, _ why: String) throws {
    if !ok { throw unreadable(decoder, why) }
}

private func unreadable(_ decoder: Decoder, _ why: String) -> DecodingError {
    .dataCorrupted(DecodingError.Context(codingPath: decoder.codingPath, debugDescription: why))
}
