import { useEffect, useRef, useState, useCallback } from "react";
import type { PoseData, GestureState } from "../game/types";

const POSE_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";
const MEDIAPIPE_WASM_URL =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";

const PUNCH_VELOCITY_THRESHOLD = 0.018;
const BLOCK_WRIST_NOSE_THRESHOLD = 0.18;
const DODGE_SHOULDER_THRESHOLD = 0.12;
const PUNCH_COOLDOWN_MS = 300;

interface WristHistory {
  x: number;
  y: number;
  t: number;
}

export function usePose(videoRef: React.RefObject<HTMLVideoElement | null>) {
  const [poseReady, setPoseReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [gesture, setGesture] = useState<GestureState>({
    jabDetected: false,
    crossDetected: false,
    blocking: false,
    dodgingLeft: false,
    dodgingRight: false,
  });

  const landmarkerRef = useRef<unknown>(null);
  const leftWristHistory = useRef<WristHistory[]>([]);
  const rightWristHistory = useRef<WristHistory[]>([]);
  const lastJabTime = useRef(0);
  const lastCrossTime = useRef(0);
  const rafRef = useRef<number>(0);
  const activeRef = useRef(true);

  const initPose = useCallback(async () => {
    try {
      const { FilesetResolver, PoseLandmarker } = await import("@mediapipe/tasks-vision");
      const vision = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);
      const landmarker = await PoseLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: POSE_MODEL_URL,
          delegate: "CPU",
        },
        runningMode: "VIDEO",
        numPoses: 1,
        minPoseDetectionConfidence: 0.5,
        minPosePresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
      landmarkerRef.current = landmarker;
      setPoseReady(true);
    } catch (err) {
      console.error("Pose init failed:", err);
      setCameraError("Failed to load pose model. Check your connection.");
    }
  }, []);

  const initCamera = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 640, height: 480, facingMode: "user" },
        audio: false,
      });
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
    } catch (err) {
      console.error("Camera error:", err);
      setCameraError("Camera access denied. Please allow webcam to play.");
    }
  }, [videoRef]);

  useEffect(() => {
    activeRef.current = true;
    initPose();
    initCamera();

    return () => {
      activeRef.current = false;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (videoRef.current?.srcObject) {
        const tracks = (videoRef.current.srcObject as MediaStream).getTracks();
        tracks.forEach((t) => t.stop());
      }
    };
  }, []);

  useEffect(() => {
    if (!poseReady || !landmarkerRef.current) return;

    let lastTs = -1;

    const detectFrame = () => {
      if (!activeRef.current) return;
      const video = videoRef.current;
      if (!video || video.readyState < 2) {
        rafRef.current = requestAnimationFrame(detectFrame);
        return;
      }

      const now = performance.now();
      if (now === lastTs) {
        rafRef.current = requestAnimationFrame(detectFrame);
        return;
      }
      lastTs = now;

      const lm = landmarkerRef.current as {
        detectForVideo: (video: HTMLVideoElement, ts: number) => { landmarks: Array<Array<{ x: number; y: number; z: number; visibility: number }>> };
      };
      const result = lm.detectForVideo(video, now);

      if (result.landmarks && result.landmarks.length > 0) {
        const landmarks = result.landmarks[0];

        const nose = landmarks[0];
        const leftShoulder = landmarks[11];
        const rightShoulder = landmarks[12];
        const leftElbow = landmarks[13];
        const rightElbow = landmarks[14];
        const leftWrist = landmarks[15];
        const rightWrist = landmarks[16];

        if (!nose || !leftShoulder || !rightShoulder || !leftWrist || !rightWrist) {
          rafRef.current = requestAnimationFrame(detectFrame);
          return;
        }

        const poseData: PoseData = {
          nose,
          leftShoulder,
          rightShoulder,
          leftWrist,
          rightWrist,
          leftElbow,
          rightElbow,
        };

        const gs = processGestures(poseData, now);
        setGesture(gs);
      } else {
        setGesture({
          jabDetected: false,
          crossDetected: false,
          blocking: false,
          dodgingLeft: false,
          dodgingRight: false,
        });
      }

      rafRef.current = requestAnimationFrame(detectFrame);
    };

    rafRef.current = requestAnimationFrame(detectFrame);

    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [poseReady]);

  function processGestures(pose: PoseData, now: number): GestureState {
    const { nose, leftShoulder, rightShoulder, leftWrist, rightWrist } = pose;

    leftWristHistory.current.push({ x: leftWrist.x, y: leftWrist.y, t: now });
    rightWristHistory.current.push({ x: rightWrist.x, y: rightWrist.y, t: now });

    const WINDOW = 100;
    leftWristHistory.current = leftWristHistory.current.filter((p) => now - p.t < WINDOW);
    rightWristHistory.current = rightWristHistory.current.filter((p) => now - p.t < WINDOW);

    let jabDetected = false;
    let crossDetected = false;

    if (leftWristHistory.current.length >= 2) {
      const oldest = leftWristHistory.current[0];
      const newest = leftWristHistory.current[leftWristHistory.current.length - 1];
      const dt = (newest.t - oldest.t) / 1000;
      if (dt > 0) {
        const vx = (newest.x - oldest.x) / dt;
        const vy = (newest.y - oldest.y) / dt;
        const speed = Math.sqrt(vx * vx + vy * vy);
        if (speed > PUNCH_VELOCITY_THRESHOLD * 10 && now - lastJabTime.current > PUNCH_COOLDOWN_MS) {
          jabDetected = true;
          lastJabTime.current = now;
          leftWristHistory.current = [];
        }
      }
    }

    if (rightWristHistory.current.length >= 2) {
      const oldest = rightWristHistory.current[0];
      const newest = rightWristHistory.current[rightWristHistory.current.length - 1];
      const dt = (newest.t - oldest.t) / 1000;
      if (dt > 0) {
        const vx = (newest.x - oldest.x) / dt;
        const vy = (newest.y - oldest.y) / dt;
        const speed = Math.sqrt(vx * vx + vy * vy);
        if (speed > PUNCH_VELOCITY_THRESHOLD * 10 && now - lastCrossTime.current > PUNCH_COOLDOWN_MS) {
          crossDetected = true;
          lastCrossTime.current = now;
          rightWristHistory.current = [];
        }
      }
    }

    const leftWristNearFace = Math.abs(leftWrist.y - nose.y) < BLOCK_WRIST_NOSE_THRESHOLD &&
      Math.abs(leftWrist.x - nose.x) < 0.25;
    const rightWristNearFace = Math.abs(rightWrist.y - nose.y) < BLOCK_WRIST_NOSE_THRESHOLD &&
      Math.abs(rightWrist.x - nose.x) < 0.25;
    const blocking = leftWristNearFace && rightWristNearFace;

    const shoulderMidX = (leftShoulder.x + rightShoulder.x) / 2;
    const dodgingLeft = shoulderMidX < 0.5 - DODGE_SHOULDER_THRESHOLD;
    const dodgingRight = shoulderMidX > 0.5 + DODGE_SHOULDER_THRESHOLD;

    return { jabDetected, crossDetected, blocking, dodgingLeft, dodgingRight };
  }

  return { gesture, poseReady, cameraError };
}
