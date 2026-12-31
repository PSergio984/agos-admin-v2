import axios from "axios";
import apiClient from "./axiosConfig";
import type {
    CameraFrameSnapshot,
    CameraStatusResponse,
} from "../../types/stream";

export const streamAPI = {
    /**
     * Newest camera frame for a site. A 404 means the camera has never
     * sent a frame — callers render a "no feed" placeholder, not an error.
     */
    getLatestFrame: async (
        locationId: number,
    ): Promise<CameraFrameSnapshot | null> => {
        try {
            const res = await apiClient.get("/stream/latest-frame", {
                params: { location_id: locationId },
            });
            return res.data as CameraFrameSnapshot;
        } catch (error) {
            if (axios.isAxiosError(error) && error.response?.status === 404) {
                return null;
            }
            throw error;
        }
    },

    /** Whether the server has received a frame recently, by its own clock. */
    getStatus: async (locationId: number): Promise<CameraStatusResponse> => {
        const res = await apiClient.get("/stream/status", {
            params: { location_id: locationId },
        });
        return res.data as CameraStatusResponse;
    },
};
