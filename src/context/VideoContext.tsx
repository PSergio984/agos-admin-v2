import {
    createContext,
    useContext,
    useEffect,
    useState,
    type ReactNode,
} from "react";
import { useWebSocketMessage } from "./WebSocketContext";
import { useCoreHook } from "./CoreContext";
import { streamAPI } from "../lib/api/stream";

interface CameraFrame {
    image: string;
    timestamp: string;
}

interface VideoContextValue {
    latestFrame: CameraFrame | null;
    isLoading: boolean;
}

const VideoContext = createContext<VideoContextValue | undefined>(undefined);

export function VideoProvider({ children }: { children: ReactNode }) {
    const [latestFrame, setLatestFrame] = useState<CameraFrame | null>(null);
    const [isLoading, setIsLoading] = useState(true);

    const { locationDetails } = useCoreHook();

    // Camera frames are site-scoped — when the scope changes, reset
    // during render so the previous site's frame is never painted.
    const [seenLocationId, setSeenLocationId] = useState(
        locationDetails.location_id,
    );
    if (seenLocationId !== locationDetails.location_id) {
        setSeenLocationId(locationDetails.location_id);
        setLatestFrame(null);
        setIsLoading(true);
    }

    // Seed with the last received frame, since the socket only carries new ones.
    useEffect(() => {
        const locationId = locationDetails.location_id;
        if (!locationId) return;

        let cancelled = false;
        const fetchInitialFrame = async () => {
            try {
                const snapshot = await streamAPI.getLatestFrame(locationId);
                if (cancelled) return;
                // A live push may have beaten the REST response — keep it.
                setLatestFrame((prev) => prev ?? snapshot);
                setIsLoading(false);
            } catch {
                // Camera state is unknown — keep waiting for a live push.
            }
        };
        void fetchInitialFrame();
        return () => {
            cancelled = true;
        };
    }, [locationDetails.location_id]);

    useWebSocketMessage<CameraFrame>("camera_update", (data) => {
        setLatestFrame(data);
        setIsLoading(false);
    });

    return (
        <VideoContext.Provider value={{ latestFrame, isLoading }}>
            {children}
        </VideoContext.Provider>
    );
}

export function useVideoContext() {
    const context = useContext(VideoContext);
    if (context === undefined) {
        throw new Error("useVideoContext must be used within a VideoProvider");
    }
    return context;
}
