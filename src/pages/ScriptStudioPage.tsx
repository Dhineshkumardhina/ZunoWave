import React, { useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import { aiService } from '../services/aiService';
import { mockScriptProvider } from '../services/mockAiProviders';
import { countWords, estimateReadSeconds } from '../utils/formatters';
import { Button } from '../components/ui';

export const ScriptStudioPage: React.FC = () => {
  const {
    scriptScenes,
    scriptVersion,
    updateScriptScene,
    addScriptScene,
    deleteScriptScene,
    saveScriptVersion,
    replaceScriptScenes,
    setRoute,
    pushToast,
  } = useApp();

  const [template, setTemplate] = useState('Product Launch Film');
  const [tone, setTone] = useState('Authoritative & Clear');
  const [language, setLanguage] = useState('English (US)');
  const [duration, setDuration] = useState('90 seconds');
  const [platform, setPlatform] = useState('YouTube 16:9');
  const [audience, setAudience] = useState('Tech Early Adopters');

  const [useMockMode, setUseMockMode] = useState(true);
  const [instruction, setInstruction] = useState('');
  const [isRevising, setIsRevising] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastSummary, setLastSummary] = useState<string | null>(null);

  const totalWords = useMemo(
    () =>
      scriptScenes.reduce(
        (acc, sc) => acc + countWords(sc.narration) + countWords(sc.dialogue || ''),
        0
      ),
    [scriptScenes]
  );

  const applyAiRevision = async (customInstruction?: string) => {
    const promptText = (customInstruction ?? instruction).trim();
    if (!promptText || isRevising) return;

    setIsRevising(true);
    setErrorMsg(null);
    setLastSummary(null);

    const config = { template, tone, language, duration, platform, audience };

    try {
      if (useMockMode) {
        const result = mockScriptProvider.revise(promptText, scriptScenes, config);
        replaceScriptScenes(result.updatedScenes, 'Mock Draft Saved');
        setLastSummary(result.summary);
        setInstruction('');
        pushToast('Mock script draft applied (not live Gemini)', 'info');
      } else {
        const result = await aiService.reviseScript(promptText, scriptScenes, config);
        replaceScriptScenes(result.updatedScenes, 'v2.5 AI Saved');
        setLastSummary(result.summary);
        setInstruction('');
        pushToast('Live Gemini revision applied to Script Studio', 'success');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to reach Script Agent API.';
      setErrorMsg(msg);
      pushToast(msg, 'error');
    } finally {
      setIsRevising(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-3 flex-wrap">
          <h1 className="font-headline text-[24px] text-light-on-surface">AI Script Studio</h1>
          <span className="px-2.5 py-0.5 rounded-full text-[11.5px] font-semibold bg-success-container text-on-success-container">
            {scriptVersion}
          </span>
          <span className="text-[12.5px] font-mono text-light-on-surface-variant tabular-nums">
            {totalWords} words • ~{estimateReadSeconds(totalWords)}s read
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" icon="save" onClick={saveScriptVersion}>
            Save Draft
          </Button>
          <Button variant="secondary" size="sm" icon="add" onClick={addScriptScene}>
            Add Scene
          </Button>
          <Button
            icon="movie_edit"
            onClick={() => {
              pushToast('Script scenes synced to Video Studio timeline', 'success');
              setRoute('video');
            }}
          >
            Send to Video Studio
          </Button>
        </div>
      </div>

      {/* 6-Column Config Bar */}
      <section className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-4 grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
        {[
          { label: 'Template', val: template, set: setTemplate, opts: ['Product Launch Film', 'YouTube Explainer', 'Short-Form Reel', 'Founder Interview'] },
          { label: 'Tone', val: tone, set: setTone, opts: ['Authoritative & Clear', 'Energetic & Bold', 'Documentary Calm', 'Conversational'] },
          { label: 'Language', val: language, set: setLanguage, opts: ['English (US)', 'Spanish', 'French', 'German'] },
          { label: 'Target Duration', val: duration, set: setDuration, opts: ['45 seconds', '90 seconds', '3 minutes', '6 minutes'] },
          { label: 'Platform', val: platform, set: setPlatform, opts: ['YouTube 16:9', 'Reels / TikTok 9:16', 'LinkedIn Native'] },
          { label: 'Audience', val: audience, set: setAudience, opts: ['Tech Early Adopters', 'Marketing Leads', 'Startup Founders', 'Enterprise Buyers'] },
        ].map((cfg) => (
          <div key={cfg.label}>
            <label className="block text-[11px] font-semibold uppercase tracking-wide text-light-outline mb-1">
              {cfg.label}
            </label>
            <select
              value={cfg.val}
              onChange={(e) => cfg.set(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-light-outline-variant bg-light-surface-container-low text-[12.5px]"
            >
              {cfg.opts.map((o) => (
                <option key={o}>{o}</option>
              ))}
            </select>
          </div>
        ))}
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-8 space-y-4">
          {scriptScenes.map((scene) => {
            const sceneWords = countWords(scene.narration) + countWords(scene.dialogue || '');
            return (
              <div
                key={scene.id}
                className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 overflow-hidden"
              >
                <div className="px-5 py-3 bg-light-surface-container-low border-b border-light-surface-variant flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 flex-1 min-w-0">
                    <span className="font-mono text-[11.5px] font-semibold px-2 py-0.5 rounded bg-light-secondary-container text-light-on-secondary-container shrink-0">
                      {scene.indexLabel}
                    </span>
                    <input
                      type="text"
                      value={scene.timeRange}
                      onChange={(e) => updateScriptScene(scene.id, { timeRange: e.target.value })}
                      className="w-24 font-mono text-[12px] text-light-on-surface-variant bg-transparent border-b border-transparent focus:border-light-primary focus:outline-none"
                    />
                    <input
                      type="text"
                      value={scene.title}
                      onChange={(e) => updateScriptScene(scene.id, { title: e.target.value })}
                      className="flex-1 min-w-[140px] text-[14px] font-semibold text-light-on-surface bg-transparent border-b border-transparent focus:border-light-primary focus:outline-none"
                    />
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-[11.5px] font-mono text-light-outline tabular-nums">
                      {sceneWords} words
                    </span>
                    {scriptScenes.length > 1 && (
                      <button
                        type="button"
                        onClick={() => deleteScriptScene(scene.id)}
                        className="text-[11.5px] text-light-error hover:underline cursor-pointer"
                      >
                        Delete
                      </button>
                    )}
                  </div>
                </div>

                <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[11.5px] font-semibold text-light-on-surface-variant uppercase tracking-wide mb-1.5">
                      Visual Direction
                    </label>
                    <textarea
                      rows={3}
                      value={scene.visualDirection}
                      onChange={(e) =>
                        updateScriptScene(scene.id, { visualDirection: e.target.value })
                      }
                      className="w-full p-3 rounded-xl border border-light-outline-variant/70 bg-light-surface-container-low/50 text-[13px] text-light-on-surface leading-relaxed focus:outline-none focus:border-light-primary resize-y"
                    />
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-semibold text-light-on-surface-variant uppercase tracking-wide mb-1.5">
                      Narration
                    </label>
                    <textarea
                      rows={3}
                      value={scene.narration}
                      onChange={(e) => updateScriptScene(scene.id, { narration: e.target.value })}
                      className="w-full p-3 rounded-xl border border-light-outline-variant/70 bg-light-surface-container-lowest text-[13px] text-light-on-surface leading-relaxed focus:outline-none focus:border-light-primary resize-y"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[11.5px] font-semibold text-light-on-surface-variant uppercase tracking-wide mb-1.5">
                      Dialogue (Optional Spoken Lines)
                    </label>
                    <input
                      type="text"
                      value={scene.dialogue ?? ''}
                      onChange={(e) => updateScriptScene(scene.id, { dialogue: e.target.value })}
                      placeholder="e.g. Host: Let's look at how the pipeline cuts turnaround in half."
                      className="w-full px-3 py-2 rounded-xl border border-light-outline-variant/70 bg-light-surface-container-lowest text-[13px] text-light-on-surface focus:outline-none focus:border-light-primary"
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <aside className="xl:col-span-4 rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="h-9 w-9 rounded-xl bg-light-secondary-container text-light-primary flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[20px]">auto_awesome</span>
              </div>
              <div>
                <h2 className="font-headline text-[17px] text-light-on-surface leading-tight">
                  Script Agent Assistant
                </h2>
                <div className="text-[11.5px] text-light-on-surface-variant">
                  {useMockMode ? 'Mock draft preview' : 'Live Gemini API'}
                </div>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setUseMockMode((m) => !m)}
            className={`w-full py-1.5 rounded-lg text-[12px] font-semibold border cursor-pointer ${
              useMockMode
                ? 'bg-warning-container text-on-warning-container border-warning/40'
                : 'bg-success-container text-on-success-container border-success/40'
            }`}
          >
            {useMockMode ? 'Switch to Live Gemini API' : 'Switch to Mock Preview Provider'}
          </button>

          <div className="space-y-2">
            <div className="text-[11.5px] font-semibold uppercase tracking-wide text-light-outline">
              Quick Actions
            </div>
            {[
              'Sharpen the opening hook for 3-second retention',
              'Tighten narration phrasing by 20% for Reels pacing',
              'Add stronger product proof & visual B-roll cues',
            ].map((action) => (
              <button
                key={action}
                type="button"
                disabled={isRevising}
                onClick={() => applyAiRevision(action)}
                className="w-full text-left px-3 py-2.5 rounded-xl border border-light-surface-variant bg-light-surface-container-low hover:border-light-primary/50 text-[12.5px] font-medium text-light-on-surface transition-colors disabled:opacity-50 cursor-pointer"
              >
                {action}
              </button>
            ))}
          </div>

          <div className="space-y-2 pt-2 border-t border-light-surface-variant">
            <label className="block text-[12px] font-semibold text-light-on-surface">
              Custom Revision Instruction
            </label>
            <textarea
              rows={3}
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              placeholder="e.g. Rewrite Scene 1 for SaaS marketing directors…"
              className="w-full p-3 rounded-xl border border-light-outline-variant bg-light-surface-container-low/50 text-[13px] focus:outline-none focus:border-light-primary resize-none"
            />
            <Button
              className="w-full"
              disabled={isRevising || !instruction.trim()}
              onClick={() => applyAiRevision()}
              icon="magic_button"
            >
              {isRevising
                ? 'Applying…'
                : useMockMode
                  ? 'Generate Mock Revision'
                  : 'Apply Live AI Revision'}
            </Button>
          </div>

          {lastSummary && (
            <div className="p-3 rounded-xl bg-success-container text-on-success-container text-[12.5px]">
              {lastSummary}
            </div>
          )}
          {errorMsg && (
            <div className="p-3 rounded-xl bg-light-error-container text-light-on-error-container text-[12.5px]">
              {errorMsg}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
