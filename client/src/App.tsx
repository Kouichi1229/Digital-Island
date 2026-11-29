import { useEffect, useState } from "react";
import GameCanvas from "./components/GameCanvas";
import type { LumiSnapshot } from "./game/scenes/IslandScene";
import DialogueBox from "./components/DialogueBox";
import { gameClock, type GameTimeSnapshot } from "./game/GameClock";
import { downloadEnvironmentLog } from "./game/EnvironmentRecorder";
import { downloadUpdateDiagnostics } from "./game/DiagnosticsRecorder";
import { INITIAL_LUMI_NEEDS, type LumiNeeds } from "./game/LumiNeeds";
import "./App.css";

function App() {
  const [dialogueCollapsed, setDialogueCollapsed] = useState(false);

  const [lumiSnapshot, setLumiSnapshot] = useState<LumiSnapshot | null>(null);

  const [gameTime, setGameTime] = useState<GameTimeSnapshot>(() =>
    gameClock.getSnapshot(),
  );

  const [lumiNeeds, setLumiNeeds] = useState<LumiNeeds>(() => ({
    ...INITIAL_LUMI_NEEDS,
  }));

  const [lumiThought, setLumiThought] = useState("我正在看看這座島嶼……");

  const [lumiDeathMessage, setLumiDeathMessage] = useState<string | null>(null);

  useEffect(() => {
    return gameClock.subscribe(setGameTime);
  }, []);

  const periodIcon = {
    清晨: "🌅",
    白天: "☀️",
    黃昏: "🌇",
    夜晚: "🌙",
  }[gameTime.period];

  return (
    <main className="app">
      <header className="app-header">
        <h1>Digital Island</h1>
        <p>AI Autonomous Life Simulation</p>
      </header>

      <section className="game-section">
        <div className="game-layout">
          <div className="game-map">
            <GameCanvas
              onLumiSnapshot={setLumiSnapshot}
              onLumiThought={setLumiThought}
              onLumiDeath={setLumiDeathMessage}
              onLumiNeeds={setLumiNeeds}
              lumiNeeds={lumiNeeds}
            />

            <button
              type="button"
              onClick={downloadEnvironmentLog}
              style={{
                position: "absolute",
                top: 16,
                left: 16,
                zIndex: 1001,
                padding: "8px 12px",
                background: "#172238",
                color: "#ffffff",
                border: "1px solid #9bb5d3",
                cursor: "pointer",
              }}
            >
              匯出感知紀錄
            </button>

            <button
              type="button"
              onClick={downloadUpdateDiagnostics}
              style={{
                position: "absolute",
                top: 16,
                left: 140,
                zIndex: 1001,
                padding: "8px 12px",
                background: "#172238",
                color: "#ffffff",
                border: "1px solid #9bb5d3",
                cursor: "pointer",
              }}
            >
              匯出 Update 診斷
            </button>

            {lumiSnapshot && (
              <div
                style={{
                  position: "fixed",
                  left: 16,
                  bottom: 16,
                  zIndex: 1000,
                  padding: 12,
                  background: "#172238",
                  color: "#ffffff",
                  fontSize: 12,
                  fontFamily: "monospace",
                }}
              >
                <div>Lumi Snapshot</div>
                <div>X: {lumiSnapshot.x.toFixed(1)}</div>
                <div>Y: {lumiSnapshot.y.toFixed(1)}</div>
                <div>Direction: {lumiSnapshot.direction}</div>
                <div>Moving: {String(lumiSnapshot.isMoving)}</div>
                <div>Game Time: {lumiSnapshot.gameTime}</div>
              </div>
            )}

            {lumiDeathMessage && (
              <div
                role="alert"
                style={{
                  position: "absolute",
                  inset: 0,
                  zIndex: 2000,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "rgba(0, 0, 0, 0.72)",
                  color: "#ffffff",
                  textAlign: "center",
                  padding: 24,
                }}
              >
                <div
                  style={{
                    maxWidth: 480,
                    padding: "32px 40px",
                    background: "#172238",
                    border: "1px solid #9bb5d3",
                    borderRadius: 12,
                    boxShadow: "0 12px 40px rgba(0, 0, 0, 0.45)",
                  }}
                >
                  <div
                    style={{
                      fontSize: 48,
                      marginBottom: 16,
                    }}
                  >
                    🕊️
                  </div>

                  <h2
                    style={{
                      margin: "0 0 16px",
                      fontSize: 24,
                    }}
                  >
                    Lumi 已經倒下了
                  </h2>

                  <p
                    style={{
                      margin: 0,
                      fontSize: 16,
                      lineHeight: 1.8,
                      whiteSpace: "pre-wrap",
                    }}
                  >
                    {lumiDeathMessage}
                  </p>
                </div>
              </div>
            )}

            <div className="game-time">
              <span className="game-time__label">島嶼時間</span>
              <span className="game-time__clock">{gameTime.formattedTime}</span>
              <span className="game-time__period">
                {periodIcon} {gameTime.period}
              </span>
            </div>
          </div>

          <DialogueBox
            collapsed={dialogueCollapsed}
            onToggle={() => setDialogueCollapsed((prev) => !prev)}
            snapshot={lumiSnapshot}
            needs={lumiNeeds}
            thought={lumiThought}
          />
        </div>
      </section>
    </main>
  );
}

export default App;
