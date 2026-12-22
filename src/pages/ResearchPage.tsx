import React, { useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import { aiService } from '../services/aiService';
import { mockResearchProvider } from '../services/mockAiProviders';
import {
  useConvertFindingMutation,
  useCreateResearchFindingMutation,
  useResearchFindingsQuery,
  useToggleSaveFindingMutation,
} from '../hooks/useDomainQueries';
import { Button, LoadingState, StatusBadge } from '../components/ui';

type ResearchTab = 'discovery' | 'saved' | 'audit' | 'keywords' | 'history';

export const ResearchPage: React.FC = () => {
  const {
    activeWorkspaceUuid,
    researchFindings: localFindings,
    addResearchFindings,
    toggleSaveResearchFinding: toggleLocalSave,
    convertFindingToStrategy: convertLocalFinding,
    researchChat,
    addResearchChatMessage,
    setRoute,
    pushToast,
  } = useApp();

  const findingsQuery = useResearchFindingsQuery(activeWorkspaceUuid);
  const createFindingMutation = useCreateResearchFindingMutation(activeWorkspaceUuid);
  const toggleSaveMutation = useToggleSaveFindingMutation(activeWorkspaceUuid);
  const convertFindingMutation = useConvertFindingMutation(activeWorkspaceUuid);

  const researchFindings = useMemo(() => {
    if (!activeWorkspaceUuid) return localFindings;
    return (findingsQuery.data?.findings ?? []).map((f) => ({
      id: f.id,
      topic: f.topic,
      angle: f.angle,
      trendScore: f.trendScore,
      relevance: f.relevance,
      competition: f.competition,
      platform: f.platform ?? undefined,
      audience: f.audience ?? undefined,
      source: (f.source === 'gemini' ? 'gemini' : 'seed') as 'seed' | 'gemini' | 'mock',
      saved: f.saved,
      converted: f.converted,
    }));
  }, [activeWorkspaceUuid, findingsQuery.data?.findings, localFindings]);

  const toggleSaveResearchFinding = (id: string) => {
    if (activeWorkspaceUuid) {
      const target = researchFindings.find((f) => f.id === id);
      if (!target) return;
      toggleSaveMutation.mutate(
        { findingId: id, saved: !target.saved },
        { onSuccess: () => pushToast('Updated saved research list', 'info') }
      );
      return;
    }
    toggleLocalSave(id);
  };

  const convertFindingToStrategy = (id: string) => {
    if (activeWorkspaceUuid) {
      convertFindingMutation.mutate(id, {
        onSuccess: () => pushToast('Converted finding to Strategy Calendar', 'success'),
        onError: (err) =>
          pushToast(err instanceof Error ? err.message : 'Conversion failed.', 'error'),
      });
      return;
    }
    convertLocalFinding(id);
  };

  const [activeTab, setActiveTab] = useState<ResearchTab>('discovery');
  const [prompt, setPrompt] = useState('');
  const [audience, setAudience] = useState('Marketing Leads');
  const [platform, setPlatform] = useState('YouTube 16:9');
  const [useMockMode, setUseMockMode] = useState(true);

  const [isDiscovering, setIsDiscovering] = useState(false);
  const [discoverError, setDiscoverError] = useState<string | null>(null);

  const [chatInput, setChatInput] = useState('');
  const [isChatLoading, setIsChatLoading] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);

  const displayedFindings = useMemo(() => {
    if (activeTab === 'saved') return researchFindings.filter((f) => f.saved);
    return researchFindings;
  }, [activeTab, researchFindings]);

  const handleRunResearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const query = prompt.trim();
    if (!query || isDiscovering) return;

    setIsDiscovering(true);
    setDiscoverError(null);
    try {
      if (useMockMode) {
        const mockResults = mockResearchProvider.generate(query, audience, platform);
        if (activeWorkspaceUuid) {
          for (const item of mockResults.slice(0, 1)) {
            await createFindingMutation.mutateAsync({
              topic: item.topic,
              angle: item.angle,
              trendScore: item.trendScore,
              relevance: item.relevance,
              competition: item.competition,
              platform,
              audience,
              source: 'manual',
            });
          }
          setPrompt('');
          pushToast('Saved research finding to workspace database', 'success');
        } else {
          addResearchFindings(mockResults);
          setPrompt('');
          pushToast(`Added ${mockResults.length} MOCK preview findings (not live research)`, 'info');
        }
      } else {
        const findings = await aiService.discoverOpportunities(
          `${query} (Target audience: ${audience}; Platform: ${platform})`,
          activeWorkspaceUuid ?? undefined
        );
        if (activeWorkspaceUuid) {
          for (const f of findings) {
            await createFindingMutation.mutateAsync({
              topic: f.topic,
              angle: f.angle,
              trendScore: f.trendScore,
              relevance: f.relevance,
              competition: f.competition,
              platform,
              audience,
              source: 'gemini',
            });
          }
        } else {
          addResearchFindings(findings.map((f) => ({ ...f, audience, platform, source: 'gemini' })));
        }
        setPrompt('');
        pushToast(`Added ${findings.length} Gemini research opportunities`, 'success');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to reach Research Agent API.';
      setDiscoverError(msg);
      pushToast(msg, 'error');
    } finally {
      setIsDiscovering(false);
    }
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    const message = chatInput.trim();
    if (!message || isChatLoading) return;

    setChatInput('');
    setChatError(null);
    const updatedHistory = [
      ...researchChat,
      { id: 'tmp', role: 'user' as const, text: message, timestamp: '' },
    ];
    addResearchChatMessage('user', message);
    setIsChatLoading(true);

    try {
      if (useMockMode) {
        const reply = mockResearchProvider.reply(message);
        addResearchChatMessage('agent', reply, 'mock');
      } else {
        const reply = await aiService.sendResearchChat(
          message,
          updatedHistory,
          activeWorkspaceUuid ?? undefined
        );
        addResearchChatMessage('agent', reply, 'gemini');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to connect to Research Agent.';
      setChatError(msg);
      pushToast(msg, 'error');
    } finally {
      setIsChatLoading(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="font-headline text-[24px] text-light-on-surface">AI Research Room</h1>
          <p className="text-[13.5px] text-light-on-surface-variant">
            Benchmark hooks, save promising topics, and convert findings into Content Strategy.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setUseMockMode((m) => !m)}
            className={`px-3 py-1.5 rounded-lg text-[12px] font-semibold border whitespace-nowrap cursor-pointer ${
              useMockMode
                ? 'bg-warning-container text-on-warning-container border-warning/40'
                : 'bg-success-container text-on-success-container border-success/40'
            }`}
          >
            {useMockMode ? 'Provider: Mock Preview' : 'Provider: Live Gemini API'}
          </button>
          <Button variant="outline" icon="calendar_month" onClick={() => setRoute('strategy')}>
            Open Strategy Room
          </Button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-light-surface-variant pb-2">
        {(
          [
            { id: 'discovery', label: 'Topic Discovery' },
            {
              id: 'saved',
              label: `Saved (${researchFindings.filter((f) => f.saved).length})`,
            },
            { id: 'audit', label: 'Competitor Audit' },
            { id: 'keywords', label: 'Keywords & Gaps' },
            { id: 'history', label: 'History' },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id)}
            className={`px-3.5 py-1.5 rounded-lg text-[13px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
              activeTab === t.id
                ? 'bg-light-secondary-container text-light-on-secondary-container font-semibold'
                : 'text-light-on-surface-variant hover:bg-light-surface-container-lowest'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-8 space-y-5">
          {/* Prompt Bar with Audience & Platform */}
          <form
            onSubmit={handleRunResearch}
            className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-4 space-y-3"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <select
                value={audience}
                onChange={(e) => setAudience(e.target.value)}
                aria-label="Target audience"
                className="px-3 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-low text-[13px]"
              >
                <option>Marketing Leads</option>
                <option>Startup Founders</option>
                <option>Tech Early Adopters</option>
                <option>Enterprise Buyers</option>
              </select>
              <select
                value={platform}
                onChange={(e) => setPlatform(e.target.value)}
                aria-label="Target platform"
                className="px-3 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-low text-[13px]"
              >
                <option>YouTube 16:9</option>
                <option>Reels & TikTok 9:16</option>
                <option>LinkedIn Native</option>
                <option>Multi-Channel</option>
              </select>
            </div>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <div className="flex-1 flex items-center gap-2 px-3 py-2 rounded-lg bg-light-surface-container-low border border-light-outline-variant/70 focus-within:border-light-primary">
                <span className="material-symbols-outlined text-[19px] text-light-primary">
                  travel_explore
                </span>
                <input
                  type="text"
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="Enter a research topic (e.g. 'AI hardware launch reels hooks Q1')…"
                  className="flex-1 bg-transparent text-[13.5px] text-light-on-surface focus:outline-none"
                />
              </div>
              <Button type="submit" disabled={isDiscovering || !prompt.trim()} icon="auto_awesome">
                {isDiscovering
                  ? 'Researching…'
                  : useMockMode
                    ? 'Generate Mock Research'
                    : 'Run Live Research'}
              </Button>
            </div>
            {useMockMode && (
              <div className="text-[11.5px] text-warning font-medium">
                Mock research provider is active. Generated rows are clearly tagged as [MOCK PREVIEW]
                and are not live web data.
              </div>
            )}
            {discoverError && (
              <div className="px-3 py-2 rounded-lg bg-light-error-container text-light-on-error-container text-[12px]">
                {discoverError}
              </div>
            )}
          </form>

          {/* Opportunities Table */}
          {activeWorkspaceUuid && findingsQuery.isLoading ? (
            <LoadingState label="Loading research findings…" />
          ) : (
          <div className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-light-surface-variant flex items-center justify-between">
              <h2 className="font-headline text-[17px] text-light-on-surface">
                {activeTab === 'saved' ? 'Saved Research Topics' : 'Trending Content Opportunities'}
              </h2>
              <span className="text-[12px] font-mono text-light-on-surface-variant tabular-nums">
                {displayedFindings.length} findings
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-light-surface-container-low border-b border-light-surface-variant text-[11px] uppercase tracking-wider text-light-on-surface-variant font-semibold">
                    <th className="py-2.5 px-4">Topic & Hook Angle</th>
                    <th className="py-2.5 px-4">Trend</th>
                    <th className="py-2.5 px-4">Competition</th>
                    <th className="py-2.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-surface-variant text-[13px]">
                  {displayedFindings.map((item) => (
                    <tr key={item.id} className="hover:bg-light-surface-container-low/50">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-light-on-surface">{item.topic}</span>
                          {item.source === 'mock' && <StatusBadge label="MOCK" tone="warning" />}
                        </div>
                        <div className="text-[12px] text-light-on-surface-variant mt-0.5">
                          {item.angle}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono font-semibold text-light-primary tabular-nums whitespace-nowrap">
                        {item.trendScore}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <StatusBadge
                          label={item.competition}
                          tone={
                            item.competition === 'Low'
                              ? 'success'
                              : item.competition === 'Medium'
                                ? 'warning'
                                : 'error'
                          }
                        />
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                        <button
                          type="button"
                          onClick={() => toggleSaveResearchFinding(item.id)}
                          className={`text-[12px] font-medium cursor-pointer ${
                            item.saved ? 'text-light-primary font-semibold' : 'text-light-on-surface-variant hover:text-light-on-surface'
                          }`}
                        >
                          {item.saved ? 'Saved ★' : 'Save ☆'}
                        </button>
                        {item.converted ? (
                          <button
                            type="button"
                            onClick={() => setRoute('strategy')}
                            className="text-[12px] font-semibold text-success hover:underline cursor-pointer"
                          >
                            In Strategy ✓
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => convertFindingToStrategy(item.id)}
                            className="px-2.5 py-1 rounded-lg bg-light-secondary-container hover:bg-light-surface-variant text-light-on-secondary-container text-[12px] font-medium whitespace-nowrap cursor-pointer"
                          >
                            Convert → Strategy
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {displayedFindings.length === 0 && (
                    <tr>
                      <td
                        colSpan={4}
                        className="py-8 text-center text-[13px] text-light-on-surface-variant"
                      >
                        No saved research items yet. Click Save on any topic to bookmark it.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
          )}
        </div>

        {/* Right Chat Panel */}
        <aside className="xl:col-span-4 rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 flex flex-col h-[560px]">
          <div className="px-4 py-3.5 border-b border-light-surface-variant flex items-center gap-2">
            <div className="h-8 w-8 rounded-lg bg-light-secondary-container text-light-primary flex items-center justify-center">
              <span className="material-symbols-outlined text-[18px]">smart_toy</span>
            </div>
            <div>
              <div className="text-[13.5px] font-semibold text-light-on-surface">
                Research Agent Chat
              </div>
              <div className="text-[11px] text-light-on-surface-variant">
                {useMockMode ? 'Mock preview provider active' : 'Live Gemini server API'}
              </div>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {researchChat.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[90%] px-3.5 py-2.5 rounded-2xl text-[13px] leading-relaxed ${
                    msg.role === 'user'
                      ? 'bg-light-primary text-light-on-primary rounded-br-sm'
                      : 'bg-light-surface-container-low text-light-on-surface rounded-bl-sm'
                  }`}
                >
                  {msg.text}
                </div>
                <span className="text-[10.5px] text-light-outline mt-1 px-1">{msg.timestamp}</span>
              </div>
            ))}
            {isChatLoading && (
              <div className="text-[12px] text-light-on-surface-variant italic">
                Synthesizing response…
              </div>
            )}
            {chatError && (
              <div className="p-2.5 rounded-lg bg-light-error-container text-light-on-error-container text-[12px]">
                {chatError}
              </div>
            )}
          </div>

          <form
            onSubmit={handleSendChat}
            className="p-3 border-t border-light-surface-variant flex items-center gap-2"
          >
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="Ask about hooks, keywords, audiences…"
              className="flex-1 px-3 py-2 rounded-lg bg-light-surface-container-low border border-light-outline-variant/60 text-[13px] focus:outline-none focus:border-light-primary"
            />
            <button
              type="submit"
              disabled={isChatLoading || !chatInput.trim()}
              className="h-9 w-9 rounded-lg bg-light-primary hover:bg-light-primary-container disabled:opacity-50 text-light-on-primary flex items-center justify-center shrink-0 cursor-pointer"
              aria-label="Send message"
            >
              <span className="material-symbols-outlined text-[18px]">send</span>
            </button>
          </form>
        </aside>
      </div>
    </div>
  );
};
