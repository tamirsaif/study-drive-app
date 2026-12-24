"""Measure Study Drive with installed Python Playwright and Chromium.

Start the Vite dev and production preview servers before running this script.
"""
import argparse
import json
from pathlib import Path
from statistics import median

from playwright.sync_api import sync_playwright

FRAME_SAMPLE = """count => new Promise(resolve => {
    const frames = [];
    let previous;
    function sample(now) {
      window.sceneFrame();
      if (previous !== undefined) frames.push({ms: now - previous, ...window.renderInfo});
      previous = now;
      if (frames.length === count) resolve(frames);
      else requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
})"""

LOAD_PROBE = """() => {
    const proto = WebGL2RenderingContext.prototype;
    const draws = ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced'];
    const originals = draws.map(name => [name, proto[name]]);
    for (const [name, draw] of originals) {
      proto[name] = function (...args) {
        if (this.canvas.matches?.('.scene')) {
          performance.mark('first-webgl-draw');
          for (const [key, original] of originals) proto[key] = original;
        }
        return draw.apply(this, args);
      };
    }
    const canvasProto = HTMLCanvasElement.prototype;
    const context = canvasProto.getContext;
    canvasProto.getContext = function (type, ...args) {
      if (type === '2d' && this.width >= 2048 && this.height >= 2048) {
        performance.mark('satellite-start');
        canvasProto.getContext = context;
      }
      return context.call(this, type, ...args);
    };
    const paint = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function (image, ...args) {
      const result = paint.call(this, image, ...args);
      if (image.matches?.('.scene') && image.width === 1024 && this.canvas.width >= 2048) {
        performance.mark('satellite-tile');
      }
      return result;
    };
}"""

DEFER_HOME_CAPTURES = """() => {
    const schedule = window.setTimeout;
    window.setTimeout = function (callback, delay, ...args) {
      if (typeof callback === 'function' && /takePhotos|takeSatellite/.test(String(callback))) {
        delay = Math.max(delay, 240_000);
      }
      return schedule.call(window, callback, delay, ...args);
    };
}"""


def p95(values):
    return sorted(values)[(95 * len(values) + 99) // 100 - 1]


def summarize(frames):
    return {
        "calls": median([f["calls"] for f in frames]),
        "triangles": median([f["triangles"] for f in frames]),
        "peak_triangles": max(f["triangles"] for f in frames),
        "median_frame_ms": round(median([f["ms"] for f in frames]), 1),
        "p95_frame_ms": round(p95([f["ms"] for f in frames]), 1),
    }


def local_page(browser, *origins):
    page = browser.new_page(viewport={"width": 640, "height": 400}, device_scale_factor=1)
    page.route("**/*", lambda route: route.continue_() if any(
        route.request.url.startswith(origin + "/") for origin in origins
    ) else route.abort())
    page.set_default_timeout(120_000)
    return page


MARKING_DRAWS = """() => {
    const city = window.sceneGraph.getObjectByName('city');
    const paint = city.getObjectByName('lane-markings') ?? city.children[2];
    const stats = {calls: 0, triangles: 0, total_triangles: 0};
    const meshes = [];
    paint.traverse(object => {
        if (!object.isMesh) return;
        meshes.push([object, object.onAfterRender]);
        const triangles = object.geometry.getAttribute('position').count / 3;
        stats.total_triangles += triangles;
        object.onAfterRender = () => {
            stats.calls++;
            stats.triangles += triangles;
        };
    });
    try {
        window.sceneFrame();
        return stats;
    } finally {
        for (const [mesh, original] of meshes) mesh.onAfterRender = original;
    }
}"""


def profile(browser, dev):
    page = local_page(browser, dev)
    fixture = dev + "/?render-benchmark"
    page.route(lambda url: url == fixture, lambda route: route.fulfill(
        content_type="text/html",
        body='<canvas class="scene" style="position:fixed;inset:0;width:100%;height:100%"></canvas>',
    ))
    print("Starting the Explorer renderer", flush=True)
    page.goto(fixture, wait_until="domcontentloaded")
    page.evaluate("""async () => {
        const {appSession} = await import('/src/state/app.ts');
        const {SceneRenderer} = await import('/src/render/scene.ts');
        const {exploreStore} = await import('/src/state/explore.ts');
        const {FreeCamera} = await import('/src/render/freeCamera.ts');
        FreeCamera.prototype.flyTo = function (eye, height, look) {
            this.jumpTo(eye, height, look.heading, look.pitch);
        };
        exploreStore.setState({people: false});
        const canvas = document.querySelector('canvas');
        window.benchmarkRenderer = new SceneRenderer(canvas, appSession(), 'explore');
    }""")
    views = [("Downtown", "night"), ("View 1: bridge", "night"), ("Downtown", "afternoon")]
    results = {}
    for name, time in views:
        page.evaluate("""async ([name, time]) => {
            const {exploreStore, flyTo} = await import('/src/state/explore.ts');
            exploreStore.setState({timeOfDay: time});
            if (name === 'Downtown') {
                const blocks = window.sceneCity.blocks.filter(b => b.district === 'downtown');
                const x = blocks.reduce((sum, b) => sum + (b.lot.minX + b.lot.maxX) / 2, 0);
                const y = blocks.reduce((sum, b) => sum + (b.lot.minY + b.lot.maxY) / 2, 0);
                flyTo(x / blocks.length, y / blocks.length - 160, 70,
                      {heading: Math.PI / 2, pitch: -0.3});
            } else {
                const {photoSpots} = await import('/src/render/photoSpots.ts');
                const spot = photoSpots(window.sceneCity).find(view => view.subject === 'bridge');
                const dx = spot.target.x - spot.eye.x;
                const dy = spot.target.y - spot.eye.y;
                flyTo(spot.eye.x, spot.eye.y, spot.eyeHeight, {
                    heading: Math.atan2(dy, dx),
                    pitch: Math.atan2(spot.targetHeight - spot.eyeHeight, Math.hypot(dx, dy)),
                });
            }
        }""", [name, time])
        page.evaluate(FRAME_SAMPLE, 6)
        frames = page.evaluate(FRAME_SAMPLE, 16)
        results[f"{name}, {time}"] = {**summarize(frames), "paint": page.evaluate(MARKING_DRAWS)}
        print(json.dumps({f"{name}, {time}": results[f"{name}, {time}"]}), flush=True)
    gpu = page.evaluate("""() => {
        const gl = document.querySelector('.scene').getContext('webgl2');
        const info = gl.getExtension('WEBGL_debug_renderer_info');
        return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    }""")
    page.close()
    return {"gpu": gpu, "views": results}


def cold_load(browser, production, isolate_first_draw=False):
    page = local_page(browser, production)
    page.add_init_script(script=f"({LOAD_PROBE})();")
    if isolate_first_draw:
        page.add_init_script(script=f"({DEFER_HOME_CAPTURES})();")
    print("Opening a cold production home page", flush=True)
    page.goto(production + "/", wait_until="commit")
    page.wait_for_function("performance.getEntriesByName('first-webgl-draw').length > 0", polling=25)
    home = page.evaluate("""() => {
        const resources = performance.getEntriesByType('resource');
        const assets = resources.filter(r => /\\.(js|css)$/.test(new URL(r.name).pathname));
        return {
          first_draw_ms: Math.round(performance.getEntriesByName('first-webgl-draw')[0].startTime),
          js_css_body_bytes: assets.reduce((sum, r) => sum + r.encodedBodySize, 0),
        };
    }""")
    page.close()
    page = local_page(browser, production)
    page.add_init_script(script=f"({LOAD_PROBE})();")
    print("Opening a cold production Explorer for the atlas capture", flush=True)
    page.goto(production + "/?explore", wait_until="commit")
    page.wait_for_function("performance.getEntriesByName('satellite-tile').length > 0")
    atlas = page.evaluate("""() => {
        const tiles = performance.getEntriesByName('satellite-tile');
        const start = performance.getEntriesByName('satellite-start')[0];
        return {
          atlas_last_tile_ms: Math.round(tiles.at(-1).startTime),
          atlas_capture_ms: Math.round(tiles.at(-1).startTime - start.startTime),
          tiles: tiles.length,
        };
    }""")
    page.close()
    return {**home, **atlas}


def compare_loading(browser, variants, runs, output):
    result = {"chromium": browser.version, "load": {label: [] for label, _ in variants}}
    for round_index in range(runs):
        offset = round_index % len(variants)
        for label, origin in variants[offset:] + variants[:offset]:
            print(f"Round {round_index + 1}: {label}", flush=True)
            sample = cold_load(browser, origin, isolate_first_draw=True)
            result["load"][label].append(sample)
            output.write_text(json.dumps(result, indent=2) + "\n")
            print(json.dumps({label: sample}), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dev", default="http://127.0.0.1:5173")
    parser.add_argument("--production", default="http://127.0.0.1:4173")
    parser.add_argument(
        "--compare-production", action="append", metavar="LABEL=URL",
        help="Repeat for each production variant to interleave cold-load runs",
    )
    parser.add_argument("--chromium", default="/usr/bin/chromium")
    parser.add_argument("--runs", type=int, default=3)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if args.runs < 1:
        parser.error("--runs must be at least 1")
    variants = []
    for variant in args.compare_production or []:
        label, _, origin = variant.partition("=")
        if not label or not origin or any(label == existing for existing, _ in variants):
            parser.error("each production variant needs a unique LABEL=URL")
        variants.append((label, origin.rstrip("/")))

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=args.chromium,
            args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
        )
        if variants:
            compare_loading(browser, variants, args.runs, args.output)
            browser.close()
            return
        result = {"chromium": browser.version, "profile": [], "load": []}
        for _ in range(args.runs):
            result["profile"].append(profile(browser, args.dev))
            result["load"].append(cold_load(browser, args.production))
            args.output.write_text(json.dumps(result, indent=2) + "\n")
            print(json.dumps({key: result[key][-1] for key in ("profile", "load")}), flush=True)
        browser.close()


if __name__ == "__main__":
    main()
