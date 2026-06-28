import { useEffect, useRef, useCallback, useState } from "react";
import type { GameState, Fighter, FighterState } from "../game/types";
import { render } from "../game/renderer";
import { tickAI } from "../game/ai";
import { Audio } from "../game/audio";
import { usePose } from "../hooks/usePose";

const CANVAS_W = 800;
const CANVAS_H = 450;
const ROUND_DURATION = 60_000;
const MAX_ROUNDS = 3;

function makeFighter(isPlayer: boolean): Fighter {
  return {
    hp: 100,
    maxHp: 100,
    state: "IDLE" as FighterState,
    stateTimer: 0,
    score: 0,
    isPlayer,
    x: isPlayer ? CANVAS_W * 0.28 : CANVAS_W * 0.72,
    y: CANVAS_H * 0.62,
    facingRight: isPlayer,
    hitFlash: 0,
    dodgeOffset: 0,
    punchArm: 0,
    blockArm: 0,
  };
}

function makeInitialState(): GameState {
  return {
    player: makeFighter(true),
    ai: makeFighter(false),
    phase: "INTRO",
    roundTimer: ROUND_DURATION,
    roundTimerMax: ROUND_DURATION,
    combo: 0,
    maxCombo: 0,
    hitEffects: [],
    screenShake: 0,
    round: 1,
    maxRounds: MAX_ROUNDS,
    countdown: 3,
    aiState: "IDLE",
    aiStateTimer: 500,
    aiAttackCooldown: 1000,
    aiBlockTimer: 0,
  };
}

export default function Game() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const stateRef = useRef<GameState>(makeInitialState());
  const lastFrameRef = useRef<number>(0);
  const rafRef = useRef<number>(0);
  const shakeRef = useRef({ x: 0, y: 0, strength: 0 });
  const countdownIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const { gesture, poseReady, cameraError } = usePose(videoRef as React.RefObject<HTMLVideoElement | null>);
  const gestureRef = useRef(gesture);

  const [uiPhase, setUiPhase] = useState<string>("INTRO");
  const [cameraReady, setCameraReady] = useState(false);

  useEffect(() => {
    gestureRef.current = gesture;
  }, [gesture]);

  useEffect(() => {
    if (poseReady) setCameraReady(true);
  }, [poseReady]);

  const startRound = useCallback((state: GameState) => {
    state.phase = "COUNTDOWN";
    state.countdown = 3;
    state.player.state = "IDLE";
    state.ai.state = "IDLE";
    state.player.stateTimer = 0;
    state.ai.stateTimer = 0;
    setUiPhase("COUNTDOWN");

    Audio.roundBell();

    if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
    countdownIntervalRef.current = setInterval(() => {
      const s = stateRef.current;
      s.countdown -= 1;
      if (s.countdown <= 0) {
        clearInterval(countdownIntervalRef.current!);
        s.phase = "FIGHTING";
        s.roundTimer = ROUND_DURATION;
        setUiPhase("FIGHTING");
        Audio.countdownGo();
      } else {
        Audio.countdown();
      }
    }, 1000);
  }, []);

  const startGame = useCallback(() => {
    Audio.resume();
    const fresh = makeInitialState();
    stateRef.current = fresh;
    startRound(fresh);
  }, [startRound]);

  const processPlayerGesture = useCallback((state: GameState, dt: number) => {
    const g = gestureRef.current;
    const player = state.player;

    if (player.state === "KO") return;

    if (player.stateTimer > 0) {
      player.stateTimer -= dt;
      if (player.stateTimer <= 0) {
        player.state = "IDLE";
        player.punchArm = 0;
        player.blockArm = 0;
        player.dodgeOffset = 0;
      }
      return;
    }

    if (player.hitFlash > 0) player.hitFlash--;

    if (g.jabDetected && player.state === "IDLE") {
      player.state = "JABBING";
      player.punchArm = 1;
      player.stateTimer = 280;

      const aiBlocking = state.ai.state === "BLOCKING";
      const aiDodging = state.ai.state === "DODGING_LEFT" || state.ai.state === "DODGING_RIGHT";
      const hit = !aiBlocking && !aiDodging && state.ai.state !== "HIT";

      if (hit) {
        const dmg = 8;
        state.ai.hp = Math.max(0, state.ai.hp - dmg);
        state.combo += 1;
        state.maxCombo = Math.max(state.maxCombo, state.combo);
        const pts = dmg * state.combo;
        state.player.score += pts;
        state.hitEffects.push({
          x: state.ai.x,
          y: state.ai.y - 50,
          timer: 600,
          maxTimer: 600,
          type: "jab",
          text: state.combo >= 2 ? `${state.combo}x JAB!` : "JAB!",
        });
        state.ai.hitFlash = 10;
        state.ai.state = "HIT";
        state.ai.stateTimer = 300;
        state.screenShake = 6;
        Audio.punchHit();
        if (state.combo >= 2) Audio.combo(state.combo);
        if (state.ai.hp <= 0) {
          state.ai.state = "KO";
          state.ai.stateTimer = 9999;
          Audio.ko();
        }
      } else {
        Audio.punchMiss();
        if (aiBlocking) {
          Audio.block();
          state.hitEffects.push({
            x: state.ai.x,
            y: state.ai.y - 40,
            timer: 400,
            maxTimer: 400,
            type: "block",
            text: "BLOCKED!",
          });
        }
        state.combo = 0;
      }
    } else if (g.crossDetected && player.state === "IDLE") {
      player.state = "CROSSING";
      player.punchArm = 2;
      player.stateTimer = 320;

      const aiBlocking = state.ai.state === "BLOCKING";
      const aiDodging = state.ai.state === "DODGING_LEFT" || state.ai.state === "DODGING_RIGHT";
      const hit = !aiBlocking && !aiDodging && state.ai.state !== "HIT";

      if (hit) {
        const dmg = 13;
        state.ai.hp = Math.max(0, state.ai.hp - dmg);
        state.combo += 1;
        state.maxCombo = Math.max(state.maxCombo, state.combo);
        const pts = dmg * state.combo;
        state.player.score += pts;
        state.hitEffects.push({
          x: state.ai.x,
          y: state.ai.y - 60,
          timer: 700,
          maxTimer: 700,
          type: "cross",
          text: state.combo >= 2 ? `${state.combo}x CROSS!` : "CROSS!",
        });
        state.ai.hitFlash = 14;
        state.ai.state = "HIT";
        state.ai.stateTimer = 400;
        state.screenShake = 10;
        Audio.punchHit();
        if (state.combo >= 2) Audio.combo(state.combo);
        if (state.ai.hp <= 0) {
          state.ai.state = "KO";
          state.ai.stateTimer = 9999;
          Audio.ko();
        }
      } else {
        Audio.punchMiss();
        if (aiBlocking) {
          Audio.block();
          state.hitEffects.push({
            x: state.ai.x,
            y: state.ai.y - 40,
            timer: 400,
            maxTimer: 400,
            type: "block",
            text: "BLOCKED!",
          });
        }
        state.combo = 0;
      }
    } else if (g.blocking && player.state === "IDLE") {
      player.state = "BLOCKING";
      player.blockArm = 1;
      player.stateTimer = 200;
    } else if (g.dodgingLeft && player.state === "IDLE") {
      player.state = "DODGING_LEFT";
      player.dodgeOffset = -22;
      player.stateTimer = 250;
      Audio.dodge();
    } else if (g.dodgingRight && player.state === "IDLE") {
      player.state = "DODGING_RIGHT";
      player.dodgeOffset = 22;
      player.stateTimer = 250;
      Audio.dodge();
    }

    if (player.state === "DODGING_LEFT" || player.state === "DODGING_RIGHT") {
      player.dodgeOffset *= 0.85;
    }
  }, []);

  const gameLoop = useCallback((ts: number) => {
    const dt = Math.min(ts - lastFrameRef.current, 50);
    lastFrameRef.current = ts;

    const state = stateRef.current;
    const canvas = canvasRef.current;
    if (!canvas) {
      rafRef.current = requestAnimationFrame(gameLoop);
      return;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      rafRef.current = requestAnimationFrame(gameLoop);
      return;
    }

    if (state.phase === "FIGHTING") {
      state.roundTimer -= dt;

      processPlayerGesture(state, dt);

      const aiUpdates = tickAI(state, dt);
      Object.assign(state, aiUpdates);
      if (aiUpdates.player) state.player = aiUpdates.player;
      if (aiUpdates.ai) state.ai = aiUpdates.ai;

      state.hitEffects = state.hitEffects
        .map((fx) => ({ ...fx, timer: fx.timer - dt }))
        .filter((fx) => fx.timer > 0);

      if (state.screenShake > 0) state.screenShake = Math.max(0, state.screenShake - dt * 0.08);

      if (state.ai.state === "KO" || state.player.state === "KO") {
        const loser = state.player.state === "KO" ? "player" : "ai";
        if (loser === "ai") {
          state.ai.score = (state.ai.score || 0);
        } else {
          const aiScoreGain = 50;
          state.ai.score = (state.ai.score || 0) + aiScoreGain;
        }

        if (state.round >= MAX_ROUNDS) {
          state.phase = "GAME_OVER";
          setUiPhase("GAME_OVER");
        } else {
          state.phase = "ROUND_OVER";
          setUiPhase("ROUND_OVER");
          setTimeout(() => {
            state.round += 1;
            state.player = { ...makeFighter(true), score: state.player.score };
            state.ai = { ...makeFighter(false), score: state.ai.score };
            startRound(state);
          }, 2500);
        }
      }

      if (state.roundTimer <= 0) {
        if (state.round >= MAX_ROUNDS) {
          state.phase = "GAME_OVER";
          setUiPhase("GAME_OVER");
        } else {
          state.phase = "ROUND_OVER";
          setUiPhase("ROUND_OVER");
          setTimeout(() => {
            state.round += 1;
            state.player = { ...makeFighter(true), score: state.player.score };
            state.ai = { ...makeFighter(false), score: state.ai.score };
            startRound(state);
          }, 2500);
        }
      }
    }

    const shake = shakeRef.current;
    if (state.screenShake > 0) {
      shake.x = (Math.random() - 0.5) * state.screenShake;
      shake.y = (Math.random() - 0.5) * state.screenShake;
    } else {
      shake.x = 0;
      shake.y = 0;
    }

    render(ctx, state, CANVAS_W, CANVAS_H, shake.x, shake.y, gestureRef.current);

    rafRef.current = requestAnimationFrame(gameLoop);
  }, [processPlayerGesture, startRound]);

  useEffect(() => {
    lastFrameRef.current = performance.now();
    rafRef.current = requestAnimationFrame(gameLoop);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
    };
  }, [gameLoop]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Space" || e.code === "Enter") {
        const state = stateRef.current;
        if (state.phase === "INTRO" || state.phase === "GAME_OVER") {
          startGame();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [startGame]);

  return (
    <div
      style={{
        background: "#000",
        minHeight: "100vh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        fontFamily: "'Press Start 2P', monospace",
        userSelect: "none",
      }}
    >
      <div
        style={{
          position: "relative",
          width: CANVAS_W,
          maxWidth: "100vw",
        }}
      >
        <canvas
          ref={canvasRef}
          width={CANVAS_W}
          height={CANVAS_H}
          style={{
            display: "block",
            width: "100%",
            imageRendering: "pixelated",
            border: "3px solid #ffdd00",
            boxShadow: "0 0 30px #ffdd0088, 0 0 60px #ff440044",
            cursor: "pointer",
          }}
          onClick={() => {
            const state = stateRef.current;
            if (state.phase === "INTRO" || state.phase === "GAME_OVER") {
              startGame();
            }
          }}
        />

        <video
          ref={videoRef}
          style={{
            position: "absolute",
            bottom: 8,
            right: 8,
            width: 160,
            height: 120,
            objectFit: "cover",
            border: "2px solid #444",
            borderRadius: 4,
            opacity: 0.7,
            transform: "scaleX(-1)",
          }}
          muted
          playsInline
          autoPlay
        />

        {cameraError && (
          <div
            style={{
              position: "absolute",
              bottom: 8,
              right: 8,
              background: "rgba(180,0,0,0.9)",
              color: "#fff",
              padding: "8px 12px",
              fontSize: 9,
              fontFamily: "'Press Start 2P', monospace",
              maxWidth: 200,
              lineHeight: 1.6,
            }}
          >
            {cameraError}
          </div>
        )}

        {!cameraReady && !cameraError && (
          <div
            style={{
              position: "absolute",
              bottom: 8,
              right: 8,
              background: "rgba(0,0,0,0.8)",
              color: "#ffdd00",
              padding: "8px 12px",
              fontSize: 8,
              fontFamily: "'Press Start 2P', monospace",
              border: "1px solid #ffdd00",
            }}
          >
            LOADING POSE...
          </div>
        )}

        {poseReady && (
          <div
            style={{
              position: "absolute",
              bottom: 134,
              right: 8,
              background: "rgba(0,200,80,0.15)",
              color: "#44ff88",
              padding: "4px 8px",
              fontSize: 7,
              fontFamily: "'Press Start 2P', monospace",
              border: "1px solid #44ff88",
            }}
          >
            POSE ACTIVE
          </div>
        )}
      </div>

      <div
        style={{
          marginTop: 12,
          color: "#555",
          fontSize: 7,
          fontFamily: "'Press Start 2P', monospace",
          textAlign: "center",
          lineHeight: 2,
        }}
      >
        JAB: EXTEND LEFT WRIST FAST &nbsp;|&nbsp; CROSS: EXTEND RIGHT WRIST FAST
        &nbsp;|&nbsp; BLOCK: RAISE BOTH WRISTS TO FACE &nbsp;|&nbsp; DODGE: SHIFT SHOULDERS
      </div>
    </div>
  );
}
