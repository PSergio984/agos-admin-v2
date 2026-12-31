import { createContext, useContext, type ReactNode } from "react";
import { useCoreHook } from "./CoreContext";
import { useCameraFeed, type CameraFeedValue } from "../hooks/useCameraFeed";

const VideoContext = createContext<CameraFeedValue | undefined>(undefined);

export function VideoProvider({ children }: { children: ReactNode }) {
    const { locationDetails } = useCoreHook();
    const feed = useCameraFeed(locationDetails.location_id);

    return (
        <VideoContext.Provider value={feed}>{children}</VideoContext.Provider>
    );
}

export function useVideoContext() {
    const context = useContext(VideoContext);
    if (context === undefined) {
        throw new Error("useVideoContext must be used within a VideoProvider");
    }
    return context;
}
