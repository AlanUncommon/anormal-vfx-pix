import React, { useEffect, useState } from "react";
import {
  Check,
  CheckCircle2,
  Cpu,
  Eye,
  EyeOff,
  FolderOutput,
  Moon,
  RefreshCw,
  Save,
  Sun,
  Terminal,
  Wifi,
  XCircle
} from "lucide-react";
import { getHostBridge } from "@ui/bridge/index";
import { useStudioStore } from "@ui/store/studio-store";

const OPENAI_PRESETS = [
  { id: "openai", label: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" },
  { id: "deepseek", label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat" },
  { id: "openrouter", label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", model: "anthropic/claude-sonnet-4" },
  { id: "siliconflow", label: "硅基流动", baseUrl: "https://api.siliconflow.cn/v1", model: "Qwen/Qwen3-Coder-480B-A35B-Instruct" }
];

const ANTHROPIC_PRESETS = [
  { id: "anthropic", label: "Anthropic 官方", baseUrl: "https://api.anthropic.com", model: "claude-sonnet-4-20250514" },
  { id: "deepseek_ant", label: "DeepSeek", baseUrl: "https://api.deepseek.com/anthropic", model: "deepseek-chat" },
  { id: "bigmodel", label: "智谱 BigModel", baseUrl: "https://open.bigmodel.cn/api/anthropic", model: "glm-4.6" },
  { id: "custom_ant", label: "自定义中转", baseUrl: "", model: "claude-sonnet-4-20250514" }
];

const CLI_CANDIDATES = [
  { id: "claude", name: "Claude Code", cmd: "claude" },
  { id: "codex", name: "Codex CLI", cmd: "codex" },
  { id: "gemini", name: "Gemini CLI", cmd: "gemini" }
];

export const SettingsView: React.FC = () => {
  const studioSettings = useStudioStore(s => s.studioSettings);
  const updateStudioSettings = useStudioStore(s => s.updateStudioSettings);
  const aiConfig = useStudioStore(s => s.aiConfig);
  const refreshAiConfig = useStudioStore(s => s.refreshAiConfig);
  const showToast = useStudioStore(s => s.showToast);

  // Export settings draft
  const [exportDir, setExportDir] = useState(studioSettings.exportDir || "");
  const [alsoDownload, setAlsoDownload] = useState(studioSettings.alsoBrowserDownload !== false);

  // AI Channel Config state (Full V1 parity + auto CLI detection)
  const [provider, setProvider] = useState<"cli" | "openai" | "anthropic">("cli");
  const [cliTool, setCliTool] = useState("claude");
  const [cliModel, setCliModel] = useState("sonnet");
  const [codexHttpProvider, setCodexHttpProvider] = useState("");
  const [baseUrl, setBaseUrl] = useState("https://api.openai.com/v1");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("gpt-4o-mini");
  const [anthropicBaseUrl, setAnthropicBaseUrl] = useState("https://api.anthropic.com");
  const [anthropicApiKey, setAnthropicApiKey] = useState("");
  const [anthropicModel, setAnthropicModel] = useState("claude-sonnet-4-20250514");
  const [anthropicVersion, setAnthropicVersion] = useState("2023-06-01");
  const [showOaiKey, setShowOaiKey] = useState(false);
  const [showAntKey, setShowAntKey] = useState(false);

  const [scanningCli, setScanningCli] = useState(false);
  const [testing, setTesting] = useState(false);
  const [savingAi, setSavingAi] = useState(false);
  const [probeResult, setProbeResult] = useState<{ ok: boolean; title: string; detail: string } | null>(null);

  useEffect(() => {
    setExportDir(studioSettings.exportDir || "");
    setAlsoDownload(studioSettings.alsoBrowserDownload !== false);
  }, [studioSettings]);

  // Auto-detect local CLI environment on entering Settings page
  useEffect(() => {
    refreshAiConfig();
  }, []);

  useEffect(() => {
    if (!aiConfig) return;
    setProvider(aiConfig.provider === "openai" || aiConfig.provider === "anthropic" ? aiConfig.provider : "cli");
    setCliTool(aiConfig.cliTool || "claude");
    setCliModel(aiConfig.cliModel || "sonnet");
    setCodexHttpProvider(aiConfig.codexHttpProvider || "");
    setBaseUrl(aiConfig.baseUrl || "https://api.openai.com/v1");
    setApiKey(aiConfig.apiKey || "");
    setModel(aiConfig.model || "gpt-4o-mini");
    setAnthropicBaseUrl(aiConfig.anthropicBaseUrl || "https://api.anthropic.com");
    setAnthropicApiKey(aiConfig.anthropicApiKey || "");
    setAnthropicModel(aiConfig.anthropicModel || "claude-sonnet-4-20250514");
    setAnthropicVersion(aiConfig.anthropicVersion || "2023-06-01");
  }, [aiConfig]);

  const detectedClis: Array<{ id: string; path: string }> = Array.isArray(aiConfig?.detectedClis) ? aiConfig.detectedClis : [];
  const claudeDirect = aiConfig?.claudeDirect || null;

  const buildAiDraft = () => ({
    provider,
    cliTool,
    cliModel,
    codexHttpProvider: codexHttpProvider.trim(),
    baseUrl: baseUrl.trim(),
    apiKey: apiKey.trim(),
    model: model.trim(),
    anthropicBaseUrl: anthropicBaseUrl.trim(),
    anthropicApiKey: anthropicApiKey.trim(),
    anthropicModel: anthropicModel.trim(),
    anthropicVersion: anthropicVersion.trim() || "2023-06-01"
  });

  const handleRescanCli = async () => {
    setScanningCli(true);
    try {
      await refreshAiConfig();
      showToast("已完成本机 CLI 环境重新检测");
    } finally {
      setScanningCli(false);
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setProbeResult(null);
    try {
      const res = await getHostBridge().testAiConnection(buildAiDraft());
      if (res?.ok) {
        setProbeResult({
          ok: true,
          title: `连接成功 (${res.latencyMs || 0} ms)`,
          detail: `通道：${res.model || res.provider || provider}${res.reply ? ` · 返回：${res.reply}` : ""}`
        });
      } else {
        setProbeResult({
          ok: false,
          title: "连接测试失败",
          detail: res?.error || "请检查网络、API Key 或本机 CLI 登录状态"
        });
      }
    } catch (err: any) {
      setProbeResult({ ok: false, title: "连接测试异常", detail: err.message });
    } finally {
      setTesting(false);
    }
  };

  const handleSaveAi = async () => {
    setSavingAi(true);
    try {
      await getHostBridge().saveAiConfig(buildAiDraft());
      await refreshAiConfig();
      showToast("AI 通道配置已保存并生效");
    } catch (err: any) {
      showToast(`保存失败：${err.message}`);
    } finally {
      setSavingAi(false);
    }
  };

  const handleSaveExportSettings = async () => {
    await updateStudioSettings({
      exportDir: exportDir.trim(),
      alsoBrowserDownload: alsoDownload
    });
    showToast(exportDir.trim() ? `导出目录已设为 ${exportDir.trim()}` : "已切换为默认浏览器下载");
  };

  return (
    <div className="v2-page-shell">
      <header className="v2-page-header">
        <div>
          <h1 className="v2-page-title">工作台设置</h1>
          <p className="v2-page-sub">集中管理界面主题、本地文件导出目录与 AI 模型/本机 CLI 通道。</p>
        </div>
      </header>

      <div className="v2-scroll" style={{ padding: "20px 28px 40px" }}>
        <div className="v2-settings-stack">
          {/* ==================== SECTION 1: Theme ==================== */}
          <section className="v2-settings-card">
            <div className="v2-settings-card-head">
              <div>
                <h2>外观主题</h2>
                <p>在哑光酸橙暗色与高对比极简浅色之间一键切换，立即生效并持久化保存。</p>
              </div>
            </div>

            <div className="v2-theme-grid">
              <button
                type="button"
                className={`v2-theme-opt ${studioSettings.theme === "dark" ? "active" : ""}`}
                onClick={() => updateStudioSettings({ theme: "dark" })}
              >
                <div className="v2-theme-swatch dark">
                  <span className="dot" style={{ background: "#141414" }} />
                  <span className="dot" style={{ background: "#1d1d1d" }} />
                  <span className="dot" style={{ background: "#9EFF00" }} />
                </div>
                <div style={{ textAlign: "left", flex: 1 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600 }}>
                    <Moon size={13} />
                    <span>深色模式（默认）</span>
                  </div>
                  <div style={{ fontSize: 11, color: "var(--text-3)", marginTop: 2 }}>
                    哑光深灰画布 + 酸橙高对比聚焦，适合长时间审视像素高光
                  </div>
                </div>
                {studioSettings.theme === "dark" && <Check size={15} color="var(--accent-lime)" />}
              </button>

              <button
                type="button"
                className={`v2-theme-opt ${studioSettings.theme === "light" ? "active" : ""}`}
                onClick={() => updateStudioSettings({ theme: "light" })}
              >
                <div className="v2-theme-swatch light">
                  <span className="dot" style={{ background: "#eef0f4" }} />
                  <span className="dot" style={{ background: "#ffffff" }} />
                  <span className="dot" style={{ background: "#4d7c0f" }} />
                </div>
                <div style={{ textAlign: "left", flex: 1 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600 }}>
                    <Sun size={13} />
                    <span>浅色模式</span>
                  </div>
                  <div style={{ fontSize: 11, color: "var(--text-3)", marginTop: 2 }}>
                    明朗建筑感浅灰画布 + 森林绿强调色，日间办公清晰柔和
                  </div>
                </div>
                {studioSettings.theme === "light" && <Check size={15} color="var(--accent-lime)" />}
              </button>
            </div>
          </section>

          {/* ==================== SECTION 2: Export Directory ==================== */}
          <section className="v2-settings-card">
            <div className="v2-settings-card-head">
              <div>
                <h2>导出位置</h2>
                <p>配置 PNG 序列帧、WAV 物理音效、透明 MP4 与 MC 3D 资源包的默认落盘路径。</p>
              </div>
              <FolderOutput size={16} color="var(--accent-lime)" />
            </div>

            <div style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
              <div className="v2-field" style={{ flex: 1 }}>
                <label>本地导出目录（可填写绝对路径，或相对于工作区的目录名，例如 exports）</label>
                <input
                  className="v2-input mono"
                  style={{ height: 32 }}
                  value={exportDir}
                  onChange={e => setExportDir(e.target.value)}
                  placeholder="留空则默认由浏览器下载；例如 /Users/yourname/Desktop/vfx-exports 或 exports"
                />
              </div>
              <button className="v2-btn lime" style={{ height: 32 }} onClick={handleSaveExportSettings}>
                <Save size={13} />
                <span>保存导出路径</span>
              </button>
            </div>

            <label style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--text-2)", cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={alsoDownload}
                onChange={e => setAlsoDownload(e.target.checked)}
              />
              <span>写入本地导出目录的同时，也在浏览器中触发下载提示</span>
            </label>
          </section>

          {/* ==================== SECTION 3: AI API & Auto Local CLI Detection ==================== */}
          <section className="v2-settings-card">
            <div className="v2-settings-card-head">
              <div>
                <h2>AI 通道与本机 CLI 自动检测</h2>
                <p>自动扫描本机安装的 Claude Code / Codex / Gemini CLI，也支持 OpenAI 与 Anthropic 兼容 API。</p>
              </div>
              <Cpu size={16} color="var(--accent-lime)" />
            </div>

            {/* Provider Segmented Tabs */}
            <div className="v2-mode-seg" style={{ alignSelf: "flex-start" }}>
              {[
                { id: "cli", label: "本机 CLI 环境" },
                { id: "openai", label: "OpenAI 兼容 API" },
                { id: "anthropic", label: "Anthropic 兼容 API" }
              ].map(t => (
                <button
                  key={t.id}
                  type="button"
                  className={`v2-mode-btn ${provider === t.id ? "active" : ""}`}
                  onClick={() => {
                    setProvider(t.id as any);
                    setProbeResult(null);
                  }}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Pane 1: Local CLI with Auto-Detection */}
            {provider === "cli" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <span style={{ fontSize: 12, fontWeight: 600, color: "var(--text-2)" }}>
                    本机 CLI 检测结果（已发现 {detectedClis.length} 个）
                  </span>
                  <button className="v2-btn sm" disabled={scanningCli} onClick={handleRescanCli}>
                    <RefreshCw size={12} />
                    <span>{scanningCli ? "检测中..." : "重新检测环境"}</span>
                  </button>
                </div>

                <div className="v2-cli-grid">
                  {CLI_CANDIDATES.map(cand => {
                    const hit = detectedClis.find(c => c.id === cand.id);
                    const selected = cliTool === cand.id;
                    return (
                      <button
                        key={cand.id}
                        type="button"
                        className={`v2-cli-card ${selected ? "active" : ""} ${hit ? "detected" : "missing"}`}
                        onClick={() => {
                          setCliTool(cand.id);
                          setProbeResult(null);
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%" }}>
                          <span style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600 }}>
                            <Terminal size={13} color={hit ? "var(--accent-lime)" : "var(--text-3)"} />
                            <span>{cand.name}</span>
                          </span>
                          <span className={`v2-cli-status ${hit ? "ok" : ""}`}>
                            {hit ? "已检测到" : "未安装"}
                          </span>
                        </div>
                        <div className="mono" style={{ fontSize: 10.5, color: "var(--text-3)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", width: "100%", textAlign: "left" }}>
                          {hit ? hit.path : `未在 PATH 中找到 ${cand.cmd}`}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {cliTool === "claude" && claudeDirect && (claudeDirect.label || claudeDirect.endpoint) && (
                  <div className="v2-settings-info-banner">
                    <CheckCircle2 size={14} color="var(--accent-lime)" style={{ flexShrink: 0 }} />
                    <span>
                      已自动读取本机 `~/.claude/settings.json` 直连配置（通道：<strong className="mono">{claudeDirect.label}</strong>
                      {claudeDirect.endpoint ? (
                        <>
                          ，端点：<span className="mono">{claudeDirect.endpoint}</span>
                        </>
                      ) : null}
                      ），流式思考与生成将直接高速走 HTTPS 通道。
                    </span>
                  </div>
                )}

                <div className="v2-grid-2">
                  <div className="v2-field">
                    <label>CLI 模型档位</label>
                    <select className="v2-select" style={{ height: 32 }} value={cliModel} onChange={e => setCliModel(e.target.value)}>
                      <option value="sonnet">sonnet（均衡推荐）</option>
                      <option value="haiku">haiku（极速响应）</option>
                      <option value="default">default（跟随本机 CLI 默认配置）</option>
                    </select>
                  </div>

                  {cliTool === "codex" && (
                    <div className="v2-field">
                      <label>Codex HTTP/SSE 自定义 provider（可选）</label>
                      <input
                        className="v2-input mono"
                        style={{ height: 32 }}
                        value={codexHttpProvider}
                        onChange={e => setCodexHttpProvider(e.target.value)}
                        placeholder="如 custom（留空走 Codex 默认配置）"
                      />
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Pane 2: OpenAI Compatible */}
            {provider === "openai" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 11, color: "var(--text-3)" }}>快捷端点预设：</span>
                  {OPENAI_PRESETS.map(p => (
                    <button
                      key={p.id}
                      type="button"
                      className="v2-btn sm"
                      onClick={() => {
                        setBaseUrl(p.baseUrl);
                        setModel(p.model);
                        setProbeResult(null);
                      }}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                <div className="v2-field">
                  <label>Base URL (POST /chat/completions · SSE)</label>
                  <input className="v2-input mono" style={{ height: 32 }} value={baseUrl} onChange={e => setBaseUrl(e.target.value)} />
                </div>

                <div className="v2-grid-2">
                  <div className="v2-field">
                    <label>API Key</label>
                    <div style={{ display: "flex", gap: 5 }}>
                      <input
                        type={showOaiKey ? "text" : "password"}
                        className="v2-input mono"
                        style={{ flex: 1, height: 32 }}
                        value={apiKey}
                        onChange={e => setApiKey(e.target.value)}
                        placeholder="sk-..."
                      />
                      <button className="v2-btn icon" style={{ height: 32, width: 32 }} onClick={() => setShowOaiKey(v => !v)}>
                        {showOaiKey ? <EyeOff size={13} /> : <Eye size={13} />}
                      </button>
                    </div>
                  </div>
                  <div className="v2-field">
                    <label>Model</label>
                    <input className="v2-input mono" style={{ height: 32 }} value={model} onChange={e => setModel(e.target.value)} />
                  </div>
                </div>
              </div>
            )}

            {/* Pane 3: Anthropic Compatible */}
            {provider === "anthropic" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 11, color: "var(--text-3)" }}>快捷端点预设：</span>
                  {ANTHROPIC_PRESETS.map(p => (
                    <button
                      key={p.id}
                      type="button"
                      className="v2-btn sm"
                      onClick={() => {
                        if (p.baseUrl) setAnthropicBaseUrl(p.baseUrl);
                        setAnthropicModel(p.model);
                        setProbeResult(null);
                      }}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                <div className="v2-field">
                  <label>Base URL (POST /v1/messages · x-api-key)</label>
                  <input
                    className="v2-input mono"
                    style={{ height: 32 }}
                    value={anthropicBaseUrl}
                    onChange={e => setAnthropicBaseUrl(e.target.value)}
                  />
                </div>

                <div className="v2-grid-2">
                  <div className="v2-field">
                    <label>API Key</label>
                    <div style={{ display: "flex", gap: 5 }}>
                      <input
                        type={showAntKey ? "text" : "password"}
                        className="v2-input mono"
                        style={{ flex: 1, height: 32 }}
                        value={anthropicApiKey}
                        onChange={e => setAnthropicApiKey(e.target.value)}
                        placeholder="sk-ant-..."
                      />
                      <button className="v2-btn icon" style={{ height: 32, width: 32 }} onClick={() => setShowAntKey(v => !v)}>
                        {showAntKey ? <EyeOff size={13} /> : <Eye size={13} />}
                      </button>
                    </div>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "1.6fr 0.9fr", gap: 6 }}>
                    <div className="v2-field">
                      <label>Model</label>
                      <input
                        className="v2-input mono"
                        style={{ height: 32 }}
                        value={anthropicModel}
                        onChange={e => setAnthropicModel(e.target.value)}
                      />
                    </div>
                    <div className="v2-field">
                      <label>Version</label>
                      <input
                        className="v2-input mono"
                        style={{ height: 32 }}
                        value={anthropicVersion}
                        onChange={e => setAnthropicVersion(e.target.value)}
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Connectivity Test Banner */}
            {probeResult && (
              <div className={`v2-probe-banner ${probeResult.ok ? "ok" : "err"}`}>
                {probeResult.ok ? <CheckCircle2 size={15} /> : <XCircle size={15} />}
                <div>
                  <div style={{ fontWeight: 600 }}>{probeResult.title}</div>
                  <div style={{ fontSize: 11, opacity: 0.88 }}>{probeResult.detail}</div>
                </div>
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingTop: 4 }}>
              <button className="v2-btn" disabled={testing} onClick={handleTestConnection}>
                <Wifi size={13} />
                <span>{testing ? "测试连通性中..." : "测试 AI 连通性"}</span>
              </button>
              <button className="v2-btn lime" disabled={savingAi} onClick={handleSaveAi}>
                <Save size={13} />
                <span>{savingAi ? "保存中..." : "保存并启用 AI 配置"}</span>
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
