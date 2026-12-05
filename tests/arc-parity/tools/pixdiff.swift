// pixdiff: compare a Kite capture against an Arc reference, overall and per named region.
// usage: pixdiff <ref.png> <kite.png> <state> <regions.json> <outdir> [tolerance-dE]
// Prints one JSON object; writes <outdir>/<state>.heat.png and <outdir>/<state>.side.png.
import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

struct Rgba { var w: Int; var h: Int; var d: [UInt8] }

func load(_ path: String) -> CGImage {
  guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil),
        let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else { fputs("cannot read \(path)\n", stderr); exit(2) }
  return img
}

let sRGB = CGColorSpace(name: CGColorSpace.sRGB)!
func raster(_ img: CGImage, _ w: Int, _ h: Int) -> Rgba {
  var d = [UInt8](repeating: 0, count: w * h * 4)
  d.withUnsafeMutableBytes { p in
    let ctx = CGContext(data: p.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: sRGB,
                        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    ctx.interpolationQuality = .high
    ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
  }
  return Rgba(w: w, h: h, d: d)
}

func lin(_ c: Double) -> Double { c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4) }
func lab(_ r: UInt8, _ g: UInt8, _ b: UInt8) -> (Double, Double, Double) {
  let R = lin(Double(r) / 255), G = lin(Double(g) / 255), B = lin(Double(b) / 255)
  let x = (0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / 0.95047
  let y = 0.2126729 * R + 0.7151522 * G + 0.0721750 * B
  let z = (0.0193339 * R + 0.1191920 * G + 0.9503041 * B) / 1.08883
  func f(_ t: Double) -> Double { t > 0.008856 ? cbrt(t) : 7.787 * t + 16.0 / 116 }
  return (116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z)))
}

func writePNG(_ px: Rgba, _ path: String) {
  var d = px.d
  d.withUnsafeMutableBytes { p in
    let ctx = CGContext(data: p.baseAddress, width: px.w, height: px.h, bitsPerComponent: 8, bytesPerRow: px.w * 4, space: sRGB,
                        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    let out = ctx.makeImage()!
    let dest = CGImageDestinationCreateWithURL(URL(fileURLWithPath: path) as CFURL, UTType.png.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(dest, out, nil)
    CGImageDestinationFinalize(dest)
  }
}

func half(_ a: Rgba) -> Rgba {
  let w = a.w / 2, h = a.h / 2
  var o = Rgba(w: w, h: h, d: [UInt8](repeating: 255, count: w * h * 4))
  for y in 0..<h { for x in 0..<w { for c in 0..<4 {
    let i = (2 * y * a.w + 2 * x) * 4 + c, j = i + 4, k = i + a.w * 4, l = k + 4
    o.d[(y * w + x) * 4 + c] = UInt8((Int(a.d[i]) + Int(a.d[j]) + Int(a.d[k]) + Int(a.d[l])) / 4)
  } } }
  return o
}

let args = CommandLine.arguments
if args.count < 6 { fputs("usage: pixdiff ref kite state regions.json outdir [tol]\n", stderr); exit(2) }
let refImg = load(args[1]), kiteImg = load(args[2]), state = args[3], outdir = args[5]
let tol = args.count > 6 ? Double(args[6])! : 6.0
let regionsAll = try! JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: args[4]))) as! [String: Any]
let spec = regionsAll[state] as? [String: Any] ?? [:]
let sizePt = (spec["sizePt"] as? [Double]) ?? [1280, 800]
var regions = (spec["regions"] as? [String: [Double]]) ?? [:]
if let base = spec["extends"] as? String, let b = (regionsAll[base] as? [String: Any])?["regions"] as? [String: [Double]] {
  regions = b.merging(regions) { _, mine in mine }
}

let W = refImg.width, H = refImg.height
let sizeMismatch = kiteImg.width != W || kiteImg.height != H
let ref = raster(refImg, W, H), kite = raster(kiteImg, W, H)
let scale = Double(W) / sizePt[0]

var dE = [Float](repeating: 0, count: W * H)
for i in 0..<(W * H) {
  let a = lab(ref.d[i * 4], ref.d[i * 4 + 1], ref.d[i * 4 + 2]), b = lab(kite.d[i * 4], kite.d[i * 4 + 1], kite.d[i * 4 + 2])
  dE[i] = Float(sqrt(pow(a.0 - b.0, 2) + pow(a.1 - b.1, 2) + pow(a.2 - b.2, 2)))
}

func stats(_ x0: Int, _ y0: Int, _ x1: Int, _ y1: Int) -> [String: Double] {
  var n = 0, bad = 0; var sum = 0.0
  for y in max(0, y0)..<min(H, y1) { for x in max(0, x0)..<min(W, x1) {
    let v = dE[y * W + x]; n += 1; sum += Double(v); if Double(v) > tol { bad += 1 }
  } }
  if n == 0 { return ["pctDiff": 0, "meanDE": 0, "pixels": 0] }
  return ["pctDiff": (Double(bad) / Double(n) * 1000).rounded() / 10, "meanDE": (sum / Double(n) * 100).rounded() / 100, "pixels": Double(n)]
}

var out: [String: Any] = ["state": state, "tolerance": tol, "sizeMismatch": sizeMismatch]
var regOut: [String: Any] = ["whole": stats(0, 0, W, H)]
for (name, r) in regions {
  regOut[name] = stats(Int((r[0] * scale).rounded()), Int((r[1] * scale).rounded()), Int(((r[0] + r[2]) * scale).rounded()), Int(((r[1] + r[3]) * scale).rounded()))
}
out["regions"] = regOut

// heatmap: the Kite capture dimmed, tinted red by dE (full red at dE >= 30)
var heat = Rgba(w: W, h: H, d: kite.d)
for i in 0..<(W * H) {
  let t = min(1.0, Double(dE[i]) / 30.0)
  let g = (Int(kite.d[i * 4]) + Int(kite.d[i * 4 + 1]) + Int(kite.d[i * 4 + 2])) / 3 / 3
  heat.d[i * 4] = UInt8(Double(g) * (1 - t) + 255 * t)
  heat.d[i * 4 + 1] = UInt8(Double(g) * (1 - t) + 40 * t)
  heat.d[i * 4 + 2] = UInt8(Double(g) * (1 - t) + 40 * t)
  heat.d[i * 4 + 3] = 255
}
try? FileManager.default.createDirectory(atPath: outdir, withIntermediateDirectories: true)
writePNG(heat, "\(outdir)/\(state).heat.png")
let hr = half(ref), hk = half(kite), hh = half(heat)
var side = Rgba(w: hr.w * 3 + 8, h: hr.h, d: [UInt8](repeating: 255, count: (hr.w * 3 + 8) * hr.h * 4))
for (n, p) in [hr, hk, hh].enumerated() { for y in 0..<hr.h { for x in 0..<hr.w {
  let s = (y * hr.w + x) * 4, d = (y * side.w + x + n * (hr.w + 4)) * 4
  for c in 0..<4 { side.d[d + c] = p.d[s + c] }
} } }
writePNG(side, "\(outdir)/\(state).side.png")
let data = try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])
print(String(data: data, encoding: .utf8)!)
