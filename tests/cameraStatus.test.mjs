import assert from "node:assert/strict";
import { test, beforeEach, afterEach, mock } from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

// Use Vite's installed transformer dependency; no additional test framework.
const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve("vite"))("esbuild");

// The contexts are replaced so each test picks the frame the page has.
const contextStubs = `
    export const useCoreHook = () => ({
        cameraDeviceDetails: { camera_device_name: "Test camera" },
        locationDetails: { location_id: 1, location_name: "Test site" },
        setViewScope: () => {},
    });
    export const useVideoContext = () => globalThis.testVideo;
    export const useWebSocket = () => ({ isConnected: globalThis.testConnected });
    export const WebSocketProvider = ({ children }) => children;
    export const useWebSocketMessage = (type, callback) => {
        if (type !== "camera_update" || !globalThis.testPush) return;
        const frame = globalThis.testPush;
        globalThis.testPush = null;
        callback(frame);
    };`;
const bundled = await build({
    stdin: {
        contents: `
            import { createElement } from "react";
            import { renderToStaticMarkup } from "react-dom/server.browser";
            import { MemoryRouter } from "react-router-dom";
            import VideoContainer from "./src/pages/Dashboard/components/VideoContainer";
            import WallSiteTile from "./src/pages/Dashboard/components/Wall/WallSiteTile";
            export * from "./src/hooks/useCameraOnline";
            export { formatTimestamp } from "./src/lib/utils/formatter";
            export const renderDashboard = () => renderToStaticMarkup(createElement(VideoContainer));
            export const renderTile = () => renderToStaticMarkup(createElement(MemoryRouter, null,
                createElement(WallSiteTile, { site: { id: 1, name: "Test site" }, mode: "frames" })));`,
        resolveDir: fileURLToPath(new URL("..", import.meta.url)),
    },
    bundle: true, write: false, format: "esm", platform: "browser", jsx: "automatic",
    define: { "import.meta.env.VITE_API_BASE_URL": '"http://agos.test"' },
    plugins: [{
        name: "stub-contexts",
        setup(b) {
            b.onResolve({ filter: /context\/(Core|Video|WebSocket)Context$/ },
                () => ({ path: "contexts", namespace: "stub" }));
            b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: contextStubs }));
        },
    }],
});
// react-dom/server opens a MessageChannel on load that would keep node running; static rendering never uses it.
globalThis.MessageChannel = class { port1 = {}; port2 = {}; };
const {
    isCameraOnline, subscribeToClock, formatTimestamp, renderDashboard, renderTile,
} = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);

const NOW = Date.parse("2026-10-01T08:00:00Z");
const MINUTE = 60_000;
const frameAged = (ms) => ({ image: "AAAA", timestamp: new Date(NOW - ms).toISOString() });

beforeEach(() => {
    mock.timers.enable({ apis: ["Date", "setInterval"], now: NOW });
    globalThis.testConnected = true;
    globalThis.testPush = null;
});
afterEach(() => mock.timers.reset());

test("a camera is online only while its last frame is under 4 minutes old", () => {
    assert.equal(isCameraOnline(frameAged(0).timestamp), true);
    assert.equal(isCameraOnline(frameAged(4 * MINUTE - 1).timestamp), true);
    assert.equal(isCameraOnline(frameAged(4 * MINUTE).timestamp), false);
    assert.equal(isCameraOnline(undefined), false);
});

test("the status flips to offline when frames stop while the page is open", () => {
    const { timestamp } = frameAged(0);
    const seen = [];
    const unsubscribe = subscribeToClock(() => seen.push(isCameraOnline(timestamp)));
    mock.timers.tick(4 * MINUTE - 1000);
    assert.ok(seen.length > 0 && seen.every(Boolean));
    mock.timers.tick(1000);
    assert.equal(seen.at(-1), false);
    const calls = seen.length;
    unsubscribe();
    mock.timers.tick(MINUTE);
    assert.equal(seen.length, calls);
});

test("dashboard shows LIVE for a fresh frame", () => {
    globalThis.testVideo = { latestFrame: frameAged(MINUTE), isLoading: false };
    const html = renderDashboard();
    assert.match(html, />LIVE</);
    assert.doesNotMatch(html, /Camera offline/);
});

test("dashboard shows camera offline and the last image time for an old frame", () => {
    const frame = frameAged(5 * MINUTE);
    globalThis.testVideo = { latestFrame: frame, isLoading: false };
    const html = renderDashboard();
    assert.doesNotMatch(html, />LIVE</);
    assert.ok(html.includes(`Camera offline, last image at ${formatTimestamp(frame.timestamp)}`));
    assert.doesNotMatch(html, /Latency/);
});

test("dashboard shows camera offline when no frame has ever arrived", () => {
    globalThis.testVideo = { latestFrame: null, isLoading: false };
    const html = renderDashboard();
    assert.doesNotMatch(html, />LIVE</);
    assert.match(html, /Camera offline/);
    assert.doesNotMatch(html, /last image/);
    assert.match(html, /No camera feed/);
});

test("dashboard shows neither label until the first frame lookup finishes", () => {
    globalThis.testVideo = { latestFrame: null, isLoading: true };
    assert.doesNotMatch(renderDashboard(), />LIVE<|Camera offline/);
});

test("wall tile shows LIVE for a fresh frame", () => {
    globalThis.testPush = frameAged(MINUTE);
    const html = renderTile();
    assert.match(html, /LIVE/);
    assert.doesNotMatch(html, /CAMERA OFFLINE/);
});

test("wall tile shows camera offline and the last image time for an old frame", () => {
    const frame = frameAged(5 * MINUTE);
    globalThis.testPush = frame;
    const html = renderTile();
    assert.doesNotMatch(html, /LIVE/);
    assert.match(html, /CAMERA OFFLINE/);
    assert.ok(html.includes(`Last image at ${formatTimestamp(frame.timestamp)}`));
});

test("wall tile keeps the connection badge when the browser is disconnected", () => {
    globalThis.testConnected = false;
    globalThis.testPush = frameAged(MINUTE);
    const html = renderTile();
    assert.match(html, />OFFLINE</);
    assert.doesNotMatch(html, /LIVE|CAMERA OFFLINE/);
});
