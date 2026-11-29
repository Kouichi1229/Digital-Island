import "./DialogueBox.css";
import type { LumiNeeds } from "../game/LumiNeeds";
import type { LumiSnapshot } from "../game/scenes/IslandScene";

type DialogueBoxProps = {
  collapsed: boolean;
  onToggle: () => void;
  snapshot: LumiSnapshot | null;
  needs: LumiNeeds;
  thought: string;
};

function getActivity(snapshot: LumiSnapshot | null): string {
  if (!snapshot) {
    return "等待島嶼初始化";
  }

  if (!snapshot.isMoving) {
    return "正在休息";
  }

  const directions: Record<string, string> = {
    up: "向北移動",
    down: "向南移動",
    left: "向西移動",
    right: "向東移動",
  };

  return directions[snapshot.direction] ?? "正在移動";
}

function DialogueBox({
  collapsed,
  onToggle,
  snapshot,
  needs,
  thought,
}: DialogueBoxProps) {
  return (
    <aside
      className={`dialogue-panel ${collapsed ? "is-collapsed" : ""}`}
      aria-label="Lumi 對話框"
    >
      {collapsed ? (
        <button
          className="dialogue-toggle dialogue-toggle--collapsed"
          onClick={onToggle}
          aria-label="展開 Lumi 對話框"
          aria-expanded={false}
        >
          Lumi <span>›</span>
        </button>
      ) : (
        <section className="dialogue-box">
          <div className="dialogue-box__inner">
            <header className="dialogue-box__header">
              <div className="dialogue-box__name">Lumi</div>
              <div className="dialogue-box__record">生活狀態</div>
              <button
                className="dialogue-toggle"
                onClick={onToggle}
                aria-label="收合 Lumi 對話框"
                aria-expanded={true}
              >
                −
              </button>
            </header>

            <div className="dialogue-box__content">
              <div className="dialogue-box__activity">
                <span>目前活動</span>
                <strong>{getActivity(snapshot)}</strong>
              </div>

              <div className="dialogue-box__needs">
                <div className="dialogue-box__need">
                  <div className="dialogue-box__need-label">
                    <span>飢餓滿足度</span>
                    <span>{needs.hunger}/100</span>
                  </div>
                  <div
                    className="dialogue-box__progress"
                    role="progressbar"
                    aria-label="飢餓滿足度"
                    aria-valuenow={needs.hunger}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div
                      className="dialogue-box__progress-fill dialogue-box__progress-fill--hunger"
                      style={{
                        width: `${Math.max(0, Math.min(100, needs.hunger))}%`,
                      }}
                    />
                  </div>
                </div>

                <div className="dialogue-box__need">
                  <div className="dialogue-box__need-label">
                    <span>口渴滿足度</span>
                    <span>{needs.thirst}/100</span>
                  </div>
                  <div
                    className="dialogue-box__progress"
                    role="progressbar"
                    aria-label="口渴滿足度"
                    aria-valuenow={needs.thirst}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div
                      className="dialogue-box__progress-fill dialogue-box__progress-fill--thirst"
                      style={{
                        width: `${Math.max(0, Math.min(100, needs.thirst))}%`,
                      }}
                    />
                  </div>
                </div>
              </div>

              <div className="dialogue-box__thought">
                <h2>Lumi 的想法</h2>
                <p>{thought}</p>
              </div>
            </div>

            <div className="dialogue-box__footer">
              <span className="dialogue-box__hint" aria-label="下一頁" />
            </div>
          </div>
        </section>
      )}
    </aside>
  );
}

export default DialogueBox;
