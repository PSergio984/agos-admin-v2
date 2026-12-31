import { useSyncExternalStore } from "react";

// Same limit as the server's camera status: twice its 2-minute capture interval.
const CAMERA_ONLINE_WINDOW_MS = 4 * 60 * 1000;

export const isCameraOnline = (timestamp: string | undefined): boolean =>
    timestamp !== undefined &&
    Date.now() - new Date(timestamp).getTime() < CAMERA_ONLINE_WINDOW_MS;

export const subscribeToClock = (onTick: () => void): (() => void) => {
    const intervalId = setInterval(onTick, 1000);
    return () => clearInterval(intervalId);
};

/** Whether the last frame is recent; re-renders only when the answer changes. */
export const useCameraOnline = (timestamp: string | undefined): boolean => {
    const getSnapshot = () => isCameraOnline(timestamp);
    return useSyncExternalStore(subscribeToClock, getSnapshot, getSnapshot);
};
