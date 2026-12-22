import React, { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useApp } from '../context/AppContext';
import { domainApiService } from '../services/domainApiService';
import {
  queryKeys,
  useCreateStrategySlotMutation,
  useDeleteStrategySlotMutation,
  useStrategySlotsQuery,
  useUpdateStrategySlotMutation,
} from '../hooks/useDomainQueries';
import { Button, Card, LoadingState } from '../components/ui';

const PILLARS = [
  {
    name: 'Autonomous Ops Education',
    mix: 45,
    cadence: '3 deliverables / week',
    goal: 'Drive organic discovery & trial signups',
    barColor: 'bg-light-primary',
  },
  {
    name: 'Product Launches & Craft',
    mix: 35,
    cadence: '2 deliverables / week',
    goal: 'Showcase 4K studio velocity & hardware',
    barColor: 'bg-info',
  },
  {
    name: 'Founder & Customer Stories',
    mix: 20,
    cadence: '1–2 deliverables / week',
    goal: 'Build trust & enterprise buyer proof',
    barColor: 'bg-success',
  },
];

const AUDIENCE_PROFILES = [
  {
    name: 'Marketing Leads',
    channels: 'YouTube • LinkedIn',
    pain: 'Slow turnaround turning briefs into localized video ads.',
    format: '4–6 min deep dives & workflow breakdowns',
  },
  {
    name: 'Startup Founders',
    channels: 'Reels • TikTok',
    pain: 'Inconsistent social output without a full studio crew.',
    format: '45–60s vertical story clips with burned captions',
  },
  {
    name: 'Tech Early Adopters',
    channels: 'YouTube 16:9',
    pain: 'Skeptical of generic AI output; want real UI proof.',
    format: 'Cinematic 4K launches & live pipeline demos',
  },
];

export const StrategyPage: React.FC = () => {
  const {
    activeWorkspaceUuid,
    strategyCalendar: localCalendar,
    addStrategyCalendarItem: addLocalSlot,
    updateStrategyCalendarItem: updateLocalSlot,
    deleteStrategyCalendarItem: deleteLocalSlot,
    setRoute,
    pushToast,
  } = useApp();

  const slotsQuery = useStrategySlotsQuery(activeWorkspaceUuid);
  const createSlotMutation = useCreateStrategySlotMutation(activeWorkspaceUuid);
  const updateSlotMutation = useUpdateStrategySlotMutation(activeWorkspaceUuid);
  const deleteSlotMutation = useDeleteStrategySlotMutation(activeWorkspaceUuid);

  const strategyCalendar = useMemo(() => {
    if (!activeWorkspaceUuid) return localCalendar;
    return (slotsQuery.data?.slots ?? []).map((s) => ({
      id: s.id,
      date: s.scheduledDate,
      platform: (s.platform === 'Reels' || s.platform === 'LinkedIn' ? s.platform : 'YouTube') as
        | 'YouTube'
        | 'Reels'
        | 'LinkedIn',
      title: s.title,
      audience: s.audience,
      pillar: s.pillar ?? undefined,
      campaign: s.campaign ?? undefined,
    }));
  }, [activeWorkspaceUuid, localCalendar, slotsQuery.data?.slots]);

  const addStrategyCalendarItem = (item: {
    date: string;
    platform: 'YouTube' | 'Reels' | 'LinkedIn';
    title: string;
    audience: string;
    campaign?: string;
  }) => {
    if (activeWorkspaceUuid) {
      createSlotMutation.mutate(
        {
          scheduledDate: item.date,
          platform: item.platform,
          title: item.title,
          audience: item.audience,
          campaign: item.campaign,
        },
        {
          onSuccess: () => pushToast(`Planned "${item.title}" for ${item.date}`, 'success'),
          onError: (err) =>
            pushToast(err instanceof Error ? err.message : 'Failed to create slot.', 'error'),
        }
      );
      return;
    }
    addLocalSlot(item);
  };

  const updateStrategyCalendarItem = (id: string, patch: { title?: string }) => {
    if (activeWorkspaceUuid) {
      updateSlotMutation.mutate(
        { slotId: id, patch },
        { onSuccess: () => pushToast('Strategy slot updated', 'success') }
      );
      return;
    }
    updateLocalSlot(id, patch);
  };

  const deleteStrategyCalendarItem = (id: string) => {
    if (activeWorkspaceUuid) {
      deleteSlotMutation.mutate(id, {
        onSuccess: () => pushToast('Strategy slot removed', 'info'),
      });
      return;
    }
    deleteLocalSlot(id);
  };

  const [adding, setAdding] = useState(false);
  const [platformFilter, setPlatformFilter] = useState<'All' | 'YouTube' | 'Reels' | 'LinkedIn'>('All');
  const [newTitle, setNewTitle] = useState('');
  const [newDate, setNewDate] = useState('Dec 28');
  const [newPlatform, setNewPlatform] = useState<'YouTube' | 'Reels' | 'LinkedIn'>('YouTube');
  const [newAudience, setNewAudience] = useState('Marketing Leads');
  const [newCampaign, setNewCampaign] = useState('Q1 Launch Wave');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [isGeneratingPlan, setIsGeneratingPlan] = useState(false);
  const queryClient = useQueryClient();

  const handleGenerateStrategyPlan = async () => {
    if (!activeWorkspaceUuid) {
      pushToast('Sign in to a workspace to persist AI strategy plans', 'info');
      return;
    }
    setIsGeneratingPlan(true);
    try {
      const res = await domainApiService.generateStrategyPlan(activeWorkspaceUuid, {
        objective: 'Drive organic discovery and qualified pipeline across key channels',
        targetAudience: AUDIENCE_PROFILES.map((p) => p.name).join(', '),
        platforms: ['YouTube', 'Reels', 'LinkedIn'],
        persistCalendarSlots: true,
        allowFallback: true,
      });
      await queryClient.invalidateQueries({ queryKey: queryKeys.strategy(activeWorkspaceUuid) });
      pushToast(
        `Strategy plan generated (${res.executionMode === 'live-ai' ? 'Live Gemini' : 'Deterministic Engine'})`,
        'success'
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to generate strategy plan.', 'error');
    } finally {
      setIsGeneratingPlan(false);
    }
  };

  const filteredCalendar = useMemo(() => {
    if (platformFilter === 'All') return strategyCalendar;
    return strategyCalendar.filter((s) => s.platform === platformFilter);
  }, [platformFilter, strategyCalendar]);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    addStrategyCalendarItem({
      date: newDate,
      platform: newPlatform,
      title: newTitle.trim(),
      audience: newAudience,
      campaign: newCampaign.trim() || undefined,
    });
    setNewTitle('');
    setAdding(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="font-headline text-[24px] text-light-on-surface">Content Strategy Room</h1>
          <p className="text-[13.5px] text-light-on-surface-variant">
            Manage pillars, ideas, campaigns, and the December release calendar.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" icon="travel_explore" onClick={() => setRoute('research')}>
            Convert Research Finding
          </Button>
          <Button
            variant="outline"
            icon="auto_awesome"
            disabled={isGeneratingPlan}
            onClick={handleGenerateStrategyPlan}
          >
            {isGeneratingPlan ? 'Generating Plan…' : 'AI Strategy Plan'}
          </Button>
          <Button
            icon="edit_note"
            onClick={() => {
              pushToast('Campaign calendar synced to Script Studio brief', 'success');
              setRoute('scripts');
            }}
          >
            Generate Scripts
          </Button>
        </div>
      </div>

      {/* 3 Content Pillar Cards */}
      {activeWorkspaceUuid && slotsQuery.isLoading && (
        <LoadingState label="Loading strategy calendar…" />
      )}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {PILLARS.map((pillar) => (
          <Card key={pillar.name}>
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="font-headline text-[16px] text-light-on-surface">{pillar.name}</h2>
              <span className="font-mono text-[20px] font-semibold text-light-primary tabular-nums">
                {pillar.mix}%
              </span>
            </div>
            <div className="mt-3 h-2 rounded-full bg-light-surface-container overflow-hidden">
              <div className={`h-full rounded-full ${pillar.barColor}`} style={{ width: `${pillar.mix}%` }} />
            </div>
            <div className="mt-3 text-[12px] font-semibold text-light-on-surface">{pillar.cadence}</div>
            <div className="text-[12.5px] text-light-on-surface-variant mt-0.5">{pillar.goal}</div>
          </Card>
        ))}
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <Card className="xl:col-span-8 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-headline text-[18px] text-light-on-surface">
                Campaign Calendar — December 2026
              </h2>
              <p className="text-[12.5px] text-light-on-surface-variant">
                Add, edit, or delete ideas and campaign slots.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={platformFilter}
                onChange={(e) =>
                  setPlatformFilter(e.target.value as 'All' | 'YouTube' | 'Reels' | 'LinkedIn')
                }
                aria-label="Filter calendar by platform"
                className="px-2.5 py-1.5 rounded-lg border border-light-outline-variant text-[12.5px]"
              >
                <option value="All">All Platforms</option>
                <option value="YouTube">YouTube</option>
                <option value="Reels">Reels</option>
                <option value="LinkedIn">LinkedIn</option>
              </select>
              <Button variant="secondary" size="sm" icon="add" onClick={() => setAdding((v) => !v)}>
                Add Idea / Campaign
              </Button>
            </div>
          </div>

          {adding && (
            <form
              onSubmit={handleAdd}
              className="p-4 rounded-xl bg-light-surface-container-low border border-light-outline-variant/60 grid grid-cols-1 sm:grid-cols-4 gap-2.5"
            >
              <input
                type="text"
                required
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Idea / deliverable title"
                className="sm:col-span-2 px-3 py-1.5 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-[13px]"
              />
              <input
                type="text"
                value={newDate}
                onChange={(e) => setNewDate(e.target.value)}
                placeholder="Dec 28"
                className="px-3 py-1.5 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-[13px]"
              />
              <select
                value={newPlatform}
                onChange={(e) => setNewPlatform(e.target.value as 'YouTube' | 'Reels' | 'LinkedIn')}
                className="px-3 py-1.5 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-[13px]"
              >
                <option>YouTube</option>
                <option>Reels</option>
                <option>LinkedIn</option>
              </select>
              <input
                type="text"
                value={newAudience}
                onChange={(e) => setNewAudience(e.target.value)}
                placeholder="Target audience"
                className="sm:col-span-2 px-3 py-1.5 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-[13px]"
              />
              <input
                type="text"
                value={newCampaign}
                onChange={(e) => setNewCampaign(e.target.value)}
                placeholder="Campaign name"
                className="px-3 py-1.5 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-[13px]"
              />
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setAdding(false)}>
                  Cancel
                </Button>
                <Button type="submit" size="sm">
                  Save
                </Button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            {filteredCalendar.map((slot) => {
              const badge =
                slot.platform === 'YouTube'
                  ? 'bg-light-error-container text-light-on-error-container'
                  : slot.platform === 'Reels'
                    ? 'bg-light-secondary-container text-light-on-secondary-container'
                    : 'bg-info-container text-on-info-container';
              const isEditing = editingId === slot.id;
              return (
                <div
                  key={slot.id}
                  className="p-4 rounded-xl border border-light-surface-variant bg-light-surface-container-low/50 flex flex-col justify-between gap-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[12px] font-semibold text-light-on-surface-variant">
                      {slot.date}
                    </span>
                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${badge}`}>
                      {slot.platform}
                    </span>
                  </div>
                  <div>
                    {isEditing ? (
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          className="flex-1 px-2 py-1 rounded border border-light-outline-variant text-[12.5px] bg-light-surface-container-lowest"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            if (editTitle.trim()) {
                              updateStrategyCalendarItem(slot.id, { title: editTitle.trim() });
                            }
                            setEditingId(null);
                          }}
                          className="px-2 py-1 rounded bg-light-primary text-light-on-primary text-[11px]"
                        >
                          Save
                        </button>
                      </div>
                    ) : (
                      <div className="text-[14px] font-semibold text-light-on-surface leading-snug">
                        {slot.title}
                      </div>
                    )}
                    <div className="text-[12px] text-light-on-surface-variant mt-1">
                      Audience: {slot.audience}
                    </div>
                    {slot.campaign && (
                      <div className="text-[11px] text-light-primary font-medium mt-0.5">
                        Campaign: {slot.campaign}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-light-surface-variant/60">
                    <button
                      type="button"
                      onClick={() => setRoute('scripts')}
                      className="text-[12px] font-semibold text-light-primary hover:underline cursor-pointer"
                    >
                      To Script →
                    </button>
                    <div className="flex items-center gap-2 text-[11.5px]">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(slot.id);
                          setEditTitle(slot.title);
                        }}
                        className="text-light-on-surface-variant hover:text-light-on-surface cursor-pointer"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteStrategyCalendarItem(slot.id)}
                        className="text-light-error hover:underline cursor-pointer"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>

        <Card className="xl:col-span-4 space-y-3.5">
          <h2 className="font-headline text-[18px] text-light-on-surface">
            Target Audience Profiles
          </h2>
          {AUDIENCE_PROFILES.map((aud) => (
            <div
              key={aud.name}
              className="p-3.5 rounded-xl bg-light-surface-container-low border border-light-surface-variant space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13.5px] font-semibold text-light-on-surface">
                  {aud.name}
                </span>
                <span className="text-[11px] font-medium text-light-primary">{aud.channels}</span>
              </div>
              <p className="text-[12px] text-light-on-surface-variant leading-relaxed">{aud.pain}</p>
              <div className="text-[11.5px] font-medium text-light-on-surface">
                Best format: {aud.format}
              </div>
            </div>
          ))}
        </Card>
      </div>
    </div>
  );
};
