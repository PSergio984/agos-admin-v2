import { useEffect, useState, useSyncExternalStore } from "react";
import {
    useWebSocket,
    useWebSocketMessage,
} from "../context/WebSocketContext";
import { streamAPI } from "../lib/api/stream";
import type { CameraFrameSnapshot } from "../types/stream";

// Same limit as the server's camera status: twice its 2-minute capture interval.
const CAMERA_ONLINE_WINDOW_MS = 4 * 60 * 1000;
const RETRY_MS = 30 * 1000;

export type CameraFeedStatus =
    | "loading"
    | "unknown"
    | "disconnected"
    | "live"
    | "offline";

interface CameraFeed {
    frame: CameraFrameSnapshot | null;
    // When this browser learned the camera was online, so a wrong viewer
    // clock cannot matter. Null when the server says it is offline.
    onlineAt: number | null;
    isPushed: boolean;
}

export interface CameraFeedValue {
    latestFrame: CameraFrameSnapshot | null;
    isPushed: boolean;
    status: CameraFeedStatus;
}

const subscribeToClock = (onTick: () => void): (() => void) => {
    const intervalId = setInterval(onTick, 1000);
    return () => clearInterval(intervalId);
};

/** A site's newest camera frame and what can honestly be said about the camera. */
export function useCameraFeed(locationId: number): CameraFeedValue {
    const { isConnected, disconnectedSince } = useWebSocket();
    const [feed, setFeed] = useState<CameraFeed | null>(null);
    const [hasFailed, setHasFailed] = useState(false);

    // Camera frames are site-scoped — when the scope changes, reset
    // during render so the previous site's frame is never painted.
    const [seenLocationId, setSeenLocationId] = useState(locationId);
    if (seenLocationId !== locationId) {
        setSeenLocationId(locationId);
        setFeed(null);
        setHasFailed(false);
    }

    // The socket only carries new frames, so ask for the last one. Stops once
    // there is an answer or a live push, whichever comes first.
    const hasFeed = feed !== null;
    useEffect(() => {
        if (!locationId || hasFeed) return;

        let cancelled = false;
        let retryId: ReturnType<typeof setTimeout> | undefined;
        const fetchInitialFrame = async () => {
            try {
                const [frame, { is_online }] = await Promise.all([
                    streamAPI.getLatestFrame(locationId),
                    streamAPI.getStatus(locationId),
                ]);
                if (cancelled) return;
                // shortcut: the saved frame's exact age is unknown without trusting
                // the viewer's clock, so LIVE can last up to 4 minutes too long if
                // no push follows; fix when the server returns the age.
                setFeed({
                    frame,
                    onlineAt: frame && is_online ? Date.now() : null,
                    isPushed: false,
                });
            } catch {
                if (cancelled) return;
                setHasFailed(true);
                retryId = setTimeout(fetchInitialFrame, RETRY_MS);
            }
        };
        void fetchInitialFrame();
        return () => {
            cancelled = true;
            clearTimeout(retryId);
        };
    }, [locationId, hasFeed]);

    useWebSocketMessage<CameraFrameSnapshot>("camera_update", (frame) => {
        setFeed({ frame, onlineAt: Date.now(), isPushed: true });
    });

    const onlineAt = feed?.onlineAt ?? null;
    const isOnline = useSyncExternalStore(
        subscribeToClock,
        () =>
            onlineAt !== null &&
            Date.now() - onlineAt < CAMERA_ONLINE_WINDOW_MS,
    );

    const getStatus = (): CameraFeedStatus => {
        if (!feed && !hasFailed) return "loading";
        if (!isConnected && disconnectedSince) return "disconnected";
        if (!feed) return "unknown";
        return isOnline ? "live" : "offline";
    };

    return {
        latestFrame: feed?.frame ?? null,
        isPushed: feed?.isPushed ?? false,
        status: getStatus(),
    };
}
