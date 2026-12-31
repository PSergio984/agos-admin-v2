import assert from "node:assert/strict";
import { test, beforeEach, afterEach, mock } from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

// Use Vite's installed transformer dependency; no additional test framework.
const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve("vite"))("esbuild");

// Just enough DOM for React to mount the real components and run their effects.
class FakeNode {
    childNodes = []; attributes = {}; style = { setProperty() {} }; namespaceURI = "http://www.w3.org/1999/xhtml";
    constructor(nodeType, nodeName, text = "") {
        Object.assign(this, { nodeType, nodeName, tagName: nodeName, nodeValue: text, ownerDocument: globalThis.document });
    }
    get textContent() { return this.nodeValue + this.childNodes.map((n) => n.textContent).join(""); }
    set textContent(text) { this.childNodes = text ? [new FakeNode(3, "#text", text)] : []; }
    insertBefore(node, before) {
        node.parentNode?.removeChild(node);
        const index = before ? this.childNodes.indexOf(before) : this.childNodes.length;
        this.childNodes.splice(index, 0, node);
        node.parentNode = this;
    }
    appendChild(node) { this.insertBefore(node, null); }
    removeChild(node) { this.childNodes.splice(this.childNodes.indexOf(node), 1); node.parentNode = null; }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    removeAttribute(name) { delete this.attributes[name]; }
    addEventListener() {}
    removeEventListener() {}
    find(match) {
        if (match(this)) return this;
        for (const child of this.childNodes) {
            const found = child.find(match);
            if (found) return found;
        }
        return null;
    }
}
globalThis.window = globalThis;
globalThis.location = new URL("http://agos.test/");
globalThis.HTMLIFrameElement = class {};
globalThis.document = new FakeNode(9, "#document");
Object.assign(globalThis.document, {
    defaultView: globalThis,
    createElement: (name) => new FakeNode(1, name.toUpperCase()),
    createElementNS: (_ns, name) => new FakeNode(1, name),
    createTextNode: (text) => new FakeNode(3, "#text", text),
});
// The real MessageChannel would keep node running after the tests.
globalThis.MessageChannel = class {
    port1 = {};
    port2 = { postMessage: () => setImmediate(() => this.port1.onmessage({})) };
};
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const stubs = {
    CoreContext: `export const useCoreHook = () => ({
        cameraDeviceDetails: { camera_device_name: "Test camera" },
        locationDetails: { location_id: globalThis.testSite, location_name: "Test site" },
        setViewScope: () => {},
    });`,
    WebSocketContext: `
        export const useWebSocket = () => globalThis.testConnection;
        export const WebSocketProvider = ({ children }) => children;
        export const useWebSocketMessage = (type, callback) => { globalThis.testListeners[type] = callback; };`,
    axiosConfig: "export default { get: (url, config) => globalThis.testGet(url, config.params.location_id) };",
};
const bundled = await build({
    stdin: {
        contents: `
            import { act, createElement } from "react";
            import { createRoot } from "react-dom/client";
            import { MemoryRouter } from "react-router-dom";
            import { VideoProvider } from "./src/context/VideoContext";
            import VideoContainer from "./src/pages/Dashboard/components/VideoContainer";
            import WallSiteTile from "./src/pages/Dashboard/components/Wall/WallSiteTile";
            export { act, createRoot };
            export { formatTimestamp } from "./src/lib/utils/formatter";
            export const dashboard = () => createElement(VideoProvider, null, createElement(VideoContainer));
            export const wall = () => createElement(MemoryRouter, null,
                createElement(WallSiteTile, { site: { id: globalThis.testSite, name: "Test site" }, mode: "frames" }));`,
        resolveDir: fileURLToPath(new URL("..", import.meta.url)),
    },
    bundle: true, write: false, format: "esm", platform: "browser", jsx: "automatic",
    plugins: [{
        name: "stubs",
        setup(b) {
            b.onResolve({ filter: /(CoreContext|WebSocketContext|axiosConfig)$/ },
                ({ path }) => ({ path: path.split("/").at(-1), namespace: "stub" }));
            b.onLoad({ filter: /.*/, namespace: "stub" }, ({ path }) => ({ contents: stubs[path] }));
        },
    }],
});
const { act, createRoot, formatTimestamp, dashboard, wall } =
    await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);

const NOW = Date.parse("2026-10-01T08:00:00Z");
const MINUTE = 60_000;
const CONNECTED = { isConnected: true, disconnectedSince: null };
const frameAged = (ms) => ({ image: "AAAA", timestamp: new Date(Date.now() - ms).toISOString() });
const notFound = Object.assign(new Error("404"), { isAxiosError: true, response: { status: 404 } });

let server;
let requests;
let mounted;

const mount = async (view) => {
    const container = new FakeNode(1, "DIV");
    const root = createRoot(container);
    const render = () => act(async () => root.render(view()));
    mounted = {
        render, text: () => container.textContent, find: (match) => container.find(match),
        unmount: () => act(async () => root.unmount()),
    };
    await render();
    return mounted;
};
const push = (frame) => act(async () => globalThis.testListeners.camera_update(frame));
const tick = (ms) => act(async () => mock.timers.tick(ms));

beforeEach(() => {
    mock.timers.enable({ apis: ["Date", "setInterval", "setTimeout"], now: NOW });
    globalThis.testSite = 1;
    globalThis.testConnection = CONNECTED;
    globalThis.testListeners = {};
    requests = [];
    server = { frame: null, isOnline: false, isDown: false };
    globalThis.testGet = async (url, site) => {
        requests.push(`${url} ${site}`);
        const { frame, isOnline, isDown } = server;
        if (isDown) throw new Error("network");
        if (url === "/stream/status") return { data: { is_online: isOnline, last_seen: frame?.timestamp ?? null } };
        assert.equal(url, "/stream/latest-frame");
        if (!frame) throw notFound;
        return { data: frame };
    };
});
afterEach(async () => {
    await mounted.unmount();
    mock.timers.reset();
});

for (const [name, view, offline] of [["dashboard", dashboard, /Camera offline/], ["wall", wall, /CAMERA OFFLINE/]]) {
    const LIVE = /LIVE/;
    const UNKNOWN = /camera status unknown/i;

    test(`${name}: page open shows the saved frame as LIVE when the server says online`, async () => {
        server = { frame: frameAged(MINUTE), isOnline: true };
        const page = await mount(view);
        assert.match(page.text(), LIVE);
        assert.doesNotMatch(page.text(), offline);
        assert.equal(page.find((n) => n.nodeName === "IMG").attributes.src, "data:image/jpeg;base64,AAAA");
        assert.doesNotMatch(page.text(), /Latency/);
        assert.deepEqual(requests.sort(), ["/stream/latest-frame 1", "/stream/status 1"]);
    });

    test(`${name}: page open shows offline and the last image time when the server says offline`, async () => {
        server = { frame: frameAged(5 * MINUTE), isOnline: false };
        const page = await mount(view);
        assert.doesNotMatch(page.text(), LIVE);
        assert.match(page.text(), offline);
        assert.ok(page.text().includes(`ast image at ${formatTimestamp(server.frame.timestamp)}`));
    });

    test(`${name}: shows offline when no frame has ever arrived`, async () => {
        const page = await mount(view);
        assert.match(page.text(), offline);
        assert.match(page.text(), /No camera feed/);
        assert.doesNotMatch(page.text(), /LIVE|last image/i);
    });

    test(`${name}: makes no claim until the first answer`, async () => {
        globalThis.testGet = () => new Promise(() => {});
        const page = await mount(view);
        assert.doesNotMatch(page.text(), LIVE);
        assert.doesNotMatch(page.text(), offline);
        assert.doesNotMatch(page.text(), UNKNOWN);
    });

    test(`${name}: flips to offline 4 minutes after the last push and back on the next one`, async () => {
        const page = await mount(view);
        await push(frameAged(0));
        await tick(4 * MINUTE - 1000);
        assert.match(page.text(), LIVE);
        await tick(1000);
        assert.doesNotMatch(page.text(), LIVE);
        assert.match(page.text(), offline);
        await push(frameAged(0));
        assert.match(page.text(), LIVE);
    });

    test(`${name}: a wrong viewer clock changes neither live nor saved frames`, async () => {
        // Viewer clock 10 minutes fast: fresh frames look old.
        server = { frame: frameAged(10 * MINUTE), isOnline: true };
        const page = await mount(view);
        assert.match(page.text(), LIVE);
        await push(frameAged(10 * MINUTE));
        assert.match(page.text(), LIVE);
        assert.doesNotMatch(page.text(), /Latency[1-9]/);
        // Viewer clock 10 minutes slow: frames look like they come from the future.
        await push(frameAged(-10 * MINUTE));
        await tick(4 * MINUTE);
        assert.doesNotMatch(page.text(), LIVE);
        await page.unmount();
        server = { frame: frameAged(-10 * MINUTE), isOnline: false };
        assert.match((await mount(view)).text(), offline);
    });

    test(`${name}: failed request shows unknown and retries every 30 seconds until an answer`, async () => {
        server.isDown = true;
        const page = await mount(view);
        assert.match(page.text(), UNKNOWN);
        assert.doesNotMatch(page.text(), offline);
        assert.equal(requests.length, 2);
        await tick(29_000);
        assert.equal(requests.length, 2);
        await tick(1000);
        assert.equal(requests.length, 4);
        assert.match(page.text(), UNKNOWN);
        server = { frame: frameAged(0), isOnline: true };
        await tick(30_000);
        assert.match(page.text(), LIVE);
        await tick(2 * MINUTE);
        assert.equal(requests.length, 6);
    });

    test(`${name}: a live frame ends the unknown state and the retries`, async () => {
        server.isDown = true;
        const page = await mount(view);
        await push(frameAged(0));
        assert.match(page.text(), LIVE);
        await tick(MINUTE);
        assert.equal(requests.length, 2);
    });

    test(`${name}: retries stop on unmount and follow a site change`, async () => {
        server.isDown = true;
        const page = await mount(view);
        globalThis.testSite = 2;
        await page.render();
        requests.length = 0;
        await tick(30_000);
        assert.deepEqual(requests.sort(), ["/stream/latest-frame 2", "/stream/status 2"]);
        await page.unmount();
        await tick(MINUTE);
        assert.equal(requests.length, 2);
    });

    test(`${name}: a lost connection is not blamed on the camera`, async () => {
        const page = await mount(view);
        await push(frameAged(0));
        globalThis.testConnection = { isConnected: false, disconnectedSince: new Date() };
        await page.render();
        await tick(5 * MINUTE);
        assert.match(page.text(), name === "wall" ? /OFFLINE/ : /Connection lost/);
        assert.doesNotMatch(page.text(), LIVE);
        assert.doesNotMatch(page.text(), offline);
        globalThis.testConnection = CONNECTED;
        await page.render();
        await push(frameAged(0));
        assert.match(page.text(), LIVE);
    });
}

test("dashboard: a late answer never replaces a live frame", async () => {
    const answers = [];
    globalThis.testGet = (url) => new Promise((resolve) => answers.push([url, resolve]));
    const page = await mount(dashboard);
    await push({ ...frameAged(0), image: "BBBB" });
    await act(async () => answers.forEach(([url, resolve]) =>
        resolve({ data: url === "/stream/status" ? { is_online: false } : frameAged(5 * MINUTE) })));
    assert.match(page.text(), /LIVE/);
    assert.equal(page.find((n) => n.nodeName === "IMG").attributes.src, "data:image/jpeg;base64,BBBB");
});

test("dashboard: the label is announced to screen readers", async () => {
    const page = await mount(dashboard);
    const label = page.find((n) => n.attributes.role === "status");
    assert.match(label.textContent, /Camera offline/);
    await push(frameAged(0));
    assert.equal(page.find((n) => n.attributes.role === "status"), label);
    assert.match(label.textContent, /LIVE/);
});
