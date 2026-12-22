import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import { IMAGES } from '../data/seedData';
import { VideoExportJobSpec } from '../types';
import { domainApiService } from '../services/domainApiService';
import { videoProcessingService } from '../services/videoProcessingService';
import { ImageWithFallback } from '../components/ImageWithFallback';
import { AiVideoGenerationPanel } from '../components/AiVideoGenerationPanel';
import { Button, ProgressBar, StatusBadge } from '../components/ui';

type AspectRatio = '16:9' | '9:16' | '1:1' | '4:5';
type ExportRes = '480p' | '720p' | '1080p' | '4K';
type MediaTab = 'All Clips' | 'B-Roll' | 'Audio' | 'Captions';

interface MediaClip {
  id: string;
  assetUuid?: string;
  name: string;
  dur: string;
  durationSec: number;
  tag: MediaTab;
  thumb: string;
  localUrl?: string;
}

interface TimelineClipItem {
  uid: string;
  assetUuid?: string;
  name: string;
  startSec: number;
  endSec: number;
  transition: 'none' | 'fade';
}

interface TimelineState {
  videoTrack: TimelineClipItem[];
  brollTrack: TimelineClipItem[];
  voiceoverTrack: TimelineClipItem[];
  musicTrack: TimelineClipItem[];
  subtitles: string[];
}

const INITIAL_CLIPS: MediaClip[] = [
  {
    id: 'clip-1',
    name: 'Hardware_Hero_4K.mp4',
    dur: '00:18',
    durationSec: 18,
    tag: 'B-Roll',
    thumb: IMAGES.thumbProductLaunch,
  },
  {
    id: 'clip-2',
    name: 'Studio_Desk_Dolly.mp4',
    dur: '00:24',
    durationSec: 24,
    tag: 'B-Roll',
    thumb: IMAGES.thumbAiDocumentary,
  },
  {
    id: 'clip-3',
    name: 'Founders_Ep12_Cut.mp4',
    dur: '00:32',
    durationSec: 32,
    tag: 'All Clips',
    thumb: IMAGES.thumbPodcastSeries,
  },
  {
    id: 'clip-4',
    name: 'VO_Hardware_Launch_Master.wav',
    dur: '00:40',
    durationSec: 40,
    tag: 'Audio',
    thumb: IMAGES.thumbBrandCampaign,
  },
];

const INITIAL_TIMELINE: TimelineState = {
  videoTrack: [
    { uid: 'v-1', name: 'Hardware_Hero_4K.mp4', startSec: 0, endSec: 6, transition: 'fade' },
    { uid: 'v-2', name: 'Studio_Desk_Dolly.mp4', startSec: 0, endSec: 8, transition: 'none' },
    { uid: 'v-3', name: 'Founders_Ep12_Cut.mp4', startSec: 0, endSec: 10, transition: 'none' },
  ],
  brollTrack: [
    { uid: 'b-1', name: 'Studio_Desk_Dolly.mp4', startSec: 2, endSec: 6, transition: 'fade' },
  ],
  voiceoverTrack: [
    {
      uid: 'a-1',
      name: 'VO_Hardware_Launch_Master.wav (-14.0 LUFS)',
      startSec: 0,
      endSec: 24,
      transition: 'none',
    },
  ],
  musicTrack: [
    { uid: 'm-1', name: 'Modern_Pulse_Ambient.mp3 (-24 dB bed)', startSec: 0, endSec: 24, transition: 'none' },
  ],
  subtitles: [
    'Most teams spend 14h…',
    'Seven specialized AI agents…',
    'Live retention benchmark',
  ],
};

const AI_TOOLS = [
  { label: 'Auto Cut Silences', icon: 'content_cut' },
  { label: 'Smart B-Roll Match', icon: 'movie_filter' },
  { label: 'Dynamic Captions', icon: 'subtitles' },
  { label: 'Transition Polish', icon: 'blur_on' },
];

export const VideoStudioPage: React.FC = () => {
  const { activeWorkspaceUuid, selectedProjectId, setRoute, pushToast } = useApp();
  const fileRef = useRef<HTMLInputElement>(null);
  const objectUrlsRef = useRef<Set<string>>(new Set());

  const [localClips, setLocalClips] = useState<MediaClip[]>(INITIAL_CLIPS);
  const [ratio, setRatio] = useState<AspectRatio>('16:9');
  const [mediaTab, setMediaTab] = useState<MediaTab>('All Clips');
  const [selectedClipId, setSelectedClipId] = useState('clip-1');
  const [selectedTimelineUid, setSelectedTimelineUid] = useState('v-1');
  const [playing, setPlaying] = useState(false);
  const [playhead, setPlayhead] = useState(32);
  const [zoom, setZoom] = useState(110);
  const [showCaptions, setShowCaptions] = useState(true);

  // Undo / Redo Timeline History
  const [history, setHistory] = useState<TimelineState[]>([INITIAL_TIMELINE]);
  const [historyIdx, setHistoryIdx] = useState(0);
  const timeline = history[historyIdx] ?? INITIAL_TIMELINE;

  const commitTimeline = (next: TimelineState) => {
    setHistory((prev) => [...prev.slice(0, historyIdx + 1), next]);
    setHistoryIdx((idx) => idx + 1);
  };

  const canUndo = historyIdx > 0;
  const canRedo = historyIdx < history.length - 1;

  // Export & Render State
  const [exportOpen, setExportOpen] = useState(false);
  const [resolution, setResolution] = useState<ExportRes>('1080p');
  const [fps, setFps] = useState<24 | 30 | 60>(30);
  const [codec, setCodec] = useState<'H264' | 'HEVC'>('H264');
  const [queuedJobs, setQueuedJobs] = useState<VideoExportJobSpec[]>([]);
  const [renderedPreviewUrl, setRenderedPreviewUrl] = useState<string | null>(null);
  const [isRendering, setIsRendering] = useState(false);

  // AI Edit Plan State
  const [aiPlan, setAiPlan] = useState<{
    usefulScenes: string[];
    removeSuggestions: string[];
    brollRecommendations: string[];
    subtitleCues: string[];
    transitionSuggestions: Array<{ clipId: string; transition: 'none' | 'fade' }>;
  } | null>(null);
  const [isGeneratingPlan, setIsGeneratingPlan] = useState(false);

  // Backend state when authenticated (resilient if rendered standalone without QueryClientProvider)
  const [backendAssets, setBackendAssets] = useState<
    Array<{
      id: string;
      originalName: string;
      mediaType: string;
      durationSec: number | null;
    }>
  >([]);
  const [renderJobs, setRenderJobs] = useState<
    Array<{
      id: string;
      status: string;
      aspectRatio: string;
      resolution: string;
      progressPct: number;
      outputAssetId: string | null;
    }>
  >([]);

  const refreshStudioBackend = useCallback(async () => {
    if (!activeWorkspaceUuid) return;
    try {
      const [mediaRes, jobsRes] = await Promise.all([
        domainApiService.listMediaAssets(activeWorkspaceUuid),
        domainApiService.listVideoRenderJobs(activeWorkspaceUuid),
      ]);
      setBackendAssets(mediaRes.assets);
      setRenderJobs(jobsRes.jobs);
    } catch {
      // Keep studio usable offline/unauthenticated
    }
  }, [activeWorkspaceUuid]);

  useEffect(() => {
    if (!activeWorkspaceUuid) return;
    let active = true;
    void (async () => {
      try {
        const [mediaRes, jobsRes] = await Promise.all([
          domainApiService.listMediaAssets(activeWorkspaceUuid),
          domainApiService.listVideoRenderJobs(activeWorkspaceUuid),
        ]);
        if (!active) return;
        setBackendAssets(mediaRes.assets);
        setRenderJobs(jobsRes.jobs);
      } catch {
        // Keep studio usable offline/unauthenticated
      }
    })();
    return () => {
      active = false;
    };
  }, [activeWorkspaceUuid]);

  const clips = useMemo(() => {
    const mapped: MediaClip[] = backendAssets
      .filter((a) => ['MP4', 'MOV', 'WEBM', 'MP3', 'WAV', 'AAC', 'PNG'].includes(a.mediaType))
      .map((a) => ({
        id: a.id,
        assetUuid: a.id,
        name: a.originalName,
        dur: a.durationSec ? `${a.durationSec.toFixed(1)}s` : a.mediaType,
        durationSec: a.durationSec ?? 6,
        tag: ['MP3', 'WAV', 'AAC'].includes(a.mediaType) ? 'Audio' : 'All Clips',
        thumb: IMAGES.thumbProductLaunch,
      }));
    return [...mapped, ...localClips];
  }, [backendAssets, localClips]);

  const selectedClip = clips.find((c) => c.id === selectedClipId) ?? clips[0];
  const visibleClips = mediaTab === 'All Clips' ? clips : clips.filter((c) => c.tag === mediaTab);
  const latestRenderJob = renderJobs[0] ?? null;

  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      setPlayhead((p) => (p >= 100 ? 0 : p + 2));
    }, 250);
    return () => window.clearInterval(id);
  }, [playing]);

  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);

  const handleUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const isVideo = file.type.startsWith('video/');
    const url = URL.createObjectURL(file);
    objectUrlsRef.current.add(url);
    const next: MediaClip = {
      id: `clip-${Date.now()}`,
      name: file.name,
      dur: 'Local',
      durationSec: 6,
      tag: 'All Clips',
      thumb: isVideo ? IMAGES.thumbProductLaunch : url,
      localUrl: isVideo ? url : undefined,
    };
    setLocalClips((prev) => {
      const existing = prev.find(
        (c) => c.name === file.name && (c.localUrl || c.thumb.startsWith('blob:'))
      );
      if (existing) {
        const oldUrl =
          existing.localUrl ?? (existing.thumb.startsWith('blob:') ? existing.thumb : undefined);
        if (oldUrl) {
          URL.revokeObjectURL(oldUrl);
          objectUrlsRef.current.delete(oldUrl);
        }
        return [next, ...prev.filter((c) => c.id !== existing.id)];
      }
      return [next, ...prev];
    });
    setSelectedClipId(next.id);
    pushToast(`Added local media "${file.name}" for browser preview`, 'success');
    e.target.value = '';
  };

  // Timeline Editing Operations
  const handleSplitSelected = () => {
    const idx = timeline.videoTrack.findIndex((c) => c.uid === selectedTimelineUid);
    if (idx === -1) return;
    const target = timeline.videoTrack[idx];
    const dur = target.endSec - target.startSec;
    if (dur < 0.6) {
      pushToast('Clip is too short to split further', 'info');
      return;
    }
    const mid = Number((target.startSec + dur / 2).toFixed(2));
    const left: TimelineClipItem = { ...target, endSec: mid };
    const right: TimelineClipItem = {
      ...target,
      uid: `v-${Date.now()}`,
      startSec: mid,
      transition: 'fade',
    };
    const nextTrack = [...timeline.videoTrack];
    nextTrack.splice(idx, 1, left, right);
    commitTimeline({ ...timeline, videoTrack: nextTrack });
    pushToast(`Split "${target.name}" at ${mid}s`, 'success');
  };

  const handleTrimSelected = () => {
    const idx = timeline.videoTrack.findIndex((c) => c.uid === selectedTimelineUid);
    if (idx === -1) return;
    const target = timeline.videoTrack[idx];
    const nextEnd = Math.max(target.startSec + 0.5, Number((target.endSec - 0.5).toFixed(2)));
    const nextTrack = timeline.videoTrack.map((c, i) =>
      i === idx ? { ...c, endSec: nextEnd } : c
    );
    commitTimeline({ ...timeline, videoTrack: nextTrack });
    pushToast(`Trimmed "${target.name}" to ${target.startSec}s–${nextEnd}s`, 'success');
  };

  const handleMoveSelected = (dir: -1 | 1) => {
    const idx = timeline.videoTrack.findIndex((c) => c.uid === selectedTimelineUid);
    const swapIdx = idx + dir;
    if (idx === -1 || swapIdx < 0 || swapIdx >= timeline.videoTrack.length) return;
    const nextTrack = [...timeline.videoTrack];
    [nextTrack[idx], nextTrack[swapIdx]] = [nextTrack[swapIdx], nextTrack[idx]];
    commitTimeline({ ...timeline, videoTrack: nextTrack });
  };

  const handleToggleTransition = () => {
    const nextTrack = timeline.videoTrack.map((c) =>
      c.uid === selectedTimelineUid
        ? { ...c, transition: (c.transition === 'fade' ? 'none' : 'fade') as 'none' | 'fade' }
        : c
    );
    commitTimeline({ ...timeline, videoTrack: nextTrack });
    pushToast('Updated clip transition', 'info');
  };

  const handlePlaceClipOnTrack = (targetTrack: 'videoTrack' | 'brollTrack' | 'voiceoverTrack') => {
    const item: TimelineClipItem = {
      uid: `${targetTrack[0]}-${Date.now()}`,
      assetUuid: selectedClip.assetUuid,
      name: selectedClip.name,
      startSec: 0,
      endSec: Math.min(selectedClip.durationSec || 4, 6),
      transition: targetTrack === 'brollTrack' ? 'fade' : 'none',
    };
    commitTimeline({
      ...timeline,
      [targetTrack]: [...timeline[targetTrack], item],
    });
    pushToast(`Placed "${selectedClip.name}" on ${targetTrack}`, 'success');
  };

  const handleSaveSession = async () => {
    if (activeWorkspaceUuid && selectedProjectId) {
      try {
        await domainApiService.saveVideoTimeline(activeWorkspaceUuid, selectedProjectId, {
          aspectRatio: ratio,
          resolution,
          fps,
          tracks: timeline as unknown as Record<string, unknown>,
        });
        pushToast('Editing session saved to workspace PostgreSQL memory', 'success');
        return;
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Failed to save session.', 'error');
        return;
      }
    }
    localStorage.setItem('zunowave_video_timeline', JSON.stringify({ ratio, resolution, fps, timeline }));
    pushToast('Editing session saved locally', 'success');
  };

  const handleRestoreSession = async () => {
    if (activeWorkspaceUuid && selectedProjectId) {
      try {
        const res = await domainApiService.getVideoTimeline(activeWorkspaceUuid, selectedProjectId);
        if (res.timeline?.tracks) {
          setRatio(res.timeline.aspectRatio);
          setResolution(res.timeline.resolution);
          commitTimeline(res.timeline.tracks as unknown as TimelineState);
          pushToast('Restored editing session from workspace memory', 'success');
          return;
        }
      } catch {
        // fallback below
      }
    }
    const raw = localStorage.getItem('zunowave_video_timeline');
    if (raw) {
      const parsed = JSON.parse(raw) as { ratio: AspectRatio; resolution: ExportRes; timeline: TimelineState };
      setRatio(parsed.ratio);
      setResolution(parsed.resolution);
      commitTimeline(parsed.timeline);
      pushToast('Restored local editing session', 'success');
    } else {
      pushToast('No saved editing session found', 'info');
    }
  };

  const handleGenerateAiEditPlan = async () => {
    setIsGeneratingPlan(true);
    try {
      if (activeWorkspaceUuid) {
        const res = await domainApiService.generateAiEditPlan(activeWorkspaceUuid, {
          scriptSummary: timeline.subtitles.join(' '),
          clips: timeline.videoTrack.map((c) => ({
            id: c.uid,
            name: c.name,
            durationSec: c.endSec - c.startSec,
            tag: 'Video',
          })),
          allowFallback: true,
        });
        setAiPlan(res.plan);
        pushToast(`AI editing plan ready (${res.executionMode})`, 'success');
      } else {
        setAiPlan({
          usefulScenes: timeline.videoTrack.map((c) => `Keep ${c.name} (${c.startSec}s–${c.endSec}s)`),
          removeSuggestions: ['Remove silent pauses >0.5s between cuts'],
          brollRecommendations: ['Place Studio_Desk_Dolly.mp4 on V2 B-Roll'],
          transitionSuggestions: timeline.videoTrack.map((c, idx) => ({
            clipId: c.uid,
            transition: idx === 0 ? 'fade' : 'none',
          })),
          subtitleCues: ['Seven specialized AI agents keep you in creative control.'],
        });
        pushToast('Generated structured AI editing plan (preview)', 'info');
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'AI edit plan failed.', 'error');
    } finally {
      setIsGeneratingPlan(false);
    }
  };

  const handleApplyAiPlan = () => {
    if (!aiPlan) return;
    const transitionMap = new Map(aiPlan.transitionSuggestions.map((t) => [t.clipId, t.transition]));
    commitTimeline({
      ...timeline,
      videoTrack: timeline.videoTrack.map((c) => ({
        ...c,
        transition: transitionMap.get(c.uid) ?? c.transition,
      })),
      subtitles: aiPlan.subtitleCues,
    });
    pushToast('Applied structured AI editing plan to timeline', 'success');
  };

  const handleQueueExportSpec = async () => {
    const validClips = timeline.videoTrack.filter((c) => Boolean(c.assetUuid));
    if (activeWorkspaceUuid && validClips.length > 0) {
      setIsRendering(true);
      try {
        const res = await domainApiService.createVideoRenderJob(activeWorkspaceUuid, {
          projectId: selectedProjectId || null,
          aspectRatio: ratio,
          resolution,
          fps,
          codec,
          clips: validClips.map((c) => ({
            assetId: c.assetUuid!,
            startSec: c.startSec,
            endSec: c.endSec,
            transition: c.transition,
          })),
        });
        await refreshStudioBackend();
        if (res.job.outputAssetId) {
          const dl = await domainApiService.getMediaDownloadUrl(
            activeWorkspaceUuid,
            res.job.outputAssetId
          );
          setRenderedPreviewUrl(dl.downloadUrl);
        }
        setExportOpen(false);
        pushToast(`FFmpeg render ${res.job.status} (${res.job.progressPct}%)`, 'success');
        return;
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Render failed.', 'error');
      } finally {
        setIsRendering(false);
      }
    }

    const spec = videoProcessingService.createExportJobSpec({
      projectTitle: 'Q4 Hardware Launch Film',
      resolution: resolution === '4K' ? '4K UHD' : '1080p',
      aspectRatio: ratio,
      fps: fps === 24 ? 30 : fps,
      codec: codec === 'HEVC' ? 'H.265 / HEVC' : 'H.264',
      container: 'MP4',
      burnCaptions: showCaptions,
    });
    setQueuedJobs((prev) => [spec, ...prev]);
    setExportOpen(false);
    pushToast('Export job spec saved — upload workspace MP4 clips for real FFmpeg render', 'info');
  };

  const handleApproveLatestRender = async () => {
    if (!activeWorkspaceUuid || !latestRenderJob) return;
    try {
      await domainApiService.approveVideoRenderJob(activeWorkspaceUuid, latestRenderJob.id);
      pushToast('Final rendered video approved!', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Approval failed.', 'error');
    }
  };

  const previewFrameClass =
    ratio === '9:16'
      ? 'aspect-[9/16] max-h-[300px] mx-auto'
      : ratio === '1:1'
        ? 'aspect-square max-h-[300px] mx-auto'
        : ratio === '4:5'
          ? 'aspect-[4/5] max-h-[300px] mx-auto'
          : 'aspect-video w-full';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-headline text-[24px] text-light-on-surface">
            Advanced AI Video Studio
          </h1>
          <p className="text-[13px] text-light-on-surface-variant">
            Multi-track timeline, AI editing plans, and validated FFmpeg rendering
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" disabled={!canUndo} onClick={() => setHistoryIdx((i) => i - 1)}>
            Undo
          </Button>
          <Button size="sm" variant="outline" disabled={!canRedo} onClick={() => setHistoryIdx((i) => i + 1)}>
            Redo
          </Button>
          <Button size="sm" variant="outline" onClick={handleSaveSession}>
            Save Session
          </Button>
          <Button size="sm" variant="outline" onClick={handleRestoreSession}>
            Restore
          </Button>
          <div className="flex items-center p-1 rounded-lg bg-light-surface-container-lowest border border-light-outline-variant/70">
            {(['16:9', '9:16', '1:1', '4:5'] as AspectRatio[]).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRatio(r)}
                className={`px-2.5 py-1 rounded-md text-[12px] font-mono font-semibold whitespace-nowrap cursor-pointer ${
                  ratio === r
                    ? 'bg-light-primary text-light-on-primary'
                    : 'text-light-on-surface-variant hover:text-light-on-surface'
                }`}
              >
                {r}
              </button>
            ))}
          </div>
          <Button icon="tune" onClick={() => setExportOpen(true)}>
            Configure Export
          </Button>
        </div>
      </div>

      {/* 3/5/4 Upper Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <section className="xl:col-span-3 rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-headline text-[16px] text-light-on-surface">Media Library</h2>
            <input
              ref={fileRef}
              type="file"
              accept="video/*,image/*"
              onChange={handleUpload}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="text-[11.5px] font-semibold text-light-primary hover:underline cursor-pointer"
            >
              + Upload
            </button>
          </div>
          <div className="flex flex-wrap gap-1">
            {(['All Clips', 'B-Roll', 'Audio', 'Captions'] as MediaTab[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setMediaTab(t)}
                className={`px-2 py-1 rounded-md text-[11px] font-medium whitespace-nowrap cursor-pointer ${
                  mediaTab === t
                    ? 'bg-light-secondary-container text-light-on-secondary-container'
                    : 'text-light-on-surface-variant hover:bg-light-surface-container-low'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
          <div className="space-y-2.5 overflow-y-auto max-h-[260px]">
            {visibleClips.map((clip) => (
              <button
                key={clip.id}
                type="button"
                onClick={() => setSelectedClipId(clip.id)}
                className={`w-full flex items-center gap-2.5 p-2 rounded-xl border text-left transition-colors cursor-pointer ${
                  selectedClipId === clip.id
                    ? 'border-light-primary bg-light-secondary-container/35'
                    : 'border-light-surface-variant hover:bg-light-surface-container-low'
                }`}
              >
                <ImageWithFallback
                  src={clip.thumb}
                  alt={clip.name}
                  className="h-11 w-16 rounded-md object-cover shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <div className="text-[12px] font-semibold text-light-on-surface truncate">
                    {clip.name}
                  </div>
                  <div className="text-[11px] font-mono text-light-on-surface-variant">
                    {clip.dur} • {clip.tag}
                  </div>
                </div>
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5 pt-1 border-t border-light-surface-variant">
            <button
              type="button"
              onClick={() => handlePlaceClipOnTrack('videoTrack')}
              className="px-2 py-1 rounded-md bg-light-secondary-container text-[11px] font-semibold cursor-pointer"
            >
              + V1 Video
            </button>
            <button
              type="button"
              onClick={() => handlePlaceClipOnTrack('brollTrack')}
              className="px-2 py-1 rounded-md bg-light-secondary-container text-[11px] font-semibold cursor-pointer"
            >
              + V2 B-Roll
            </button>
            <button
              type="button"
              onClick={() => handlePlaceClipOnTrack('voiceoverTrack')}
              className="px-2 py-1 rounded-md bg-light-secondary-container text-[11px] font-semibold cursor-pointer"
            >
              + A1 VO
            </button>
          </div>
        </section>

        <section className="xl:col-span-5 rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between text-[12px]">
            <span className="font-semibold text-light-on-surface">Program Monitor</span>
            <span className="font-mono text-light-on-surface-variant">
              {resolution} • {fps} fps • {ratio}
            </span>
          </div>

          <div className="rounded-xl bg-dark-surface-container-lowest p-3 flex items-center justify-center min-h-[260px]">
            <div className={`relative rounded-lg overflow-hidden ${previewFrameClass}`}>
              {renderedPreviewUrl || selectedClip.localUrl ? (
                <video
                  src={renderedPreviewUrl ?? selectedClip.localUrl}
                  controls
                  className="w-full h-full object-cover"
                />
              ) : (
                <ImageWithFallback
                  src={selectedClip.thumb}
                  alt={selectedClip.name}
                  className="w-full h-full object-cover"
                />
              )}
              {showCaptions && !renderedPreviewUrl && !selectedClip.localUrl && (
                <div className="absolute inset-x-4 bottom-4 flex justify-center">
                  <span className="px-3 py-1 rounded-md bg-light-scrim/75 text-light-on-primary text-[12.5px] font-semibold text-center leading-snug">
                    {timeline.subtitles[0] ?? 'Seven specialized AI agents keep you in creative control.'}
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPlayhead((p) => Math.max(0, p - 10))}
                className="p-1.5 rounded-lg hover:bg-light-surface-container text-light-on-surface cursor-pointer"
                aria-label="Skip backward"
              >
                <span className="material-symbols-outlined text-[20px]">replay_10</span>
              </button>
              <button
                type="button"
                onClick={() => setPlaying((p) => !p)}
                className="h-9 w-9 rounded-full bg-light-primary hover:bg-light-primary-container text-light-on-primary flex items-center justify-center cursor-pointer"
                aria-label={playing ? 'Pause' : 'Play'}
              >
                <span className="material-symbols-outlined text-[20px]">
                  {playing ? 'pause' : 'play_arrow'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setPlayhead((p) => Math.min(100, p + 10))}
                className="p-1.5 rounded-lg hover:bg-light-surface-container text-light-on-surface cursor-pointer"
                aria-label="Skip forward"
              >
                <span className="material-symbols-outlined text-[20px]">forward_10</span>
              </button>
            </div>
            <div className="font-mono text-[12px] text-light-on-surface tabular-nums">
              00:{String(Math.round((playhead / 100) * 86)).padStart(2, '0')} / 01:26
            </div>
            <button
              type="button"
              onClick={() => setShowCaptions((c) => !c)}
              className={`px-2.5 py-1 rounded-md text-[11.5px] font-medium border cursor-pointer ${
                showCaptions
                  ? 'bg-light-secondary-container text-light-on-secondary-container border-light-primary/40'
                  : 'border-light-outline-variant text-light-on-surface-variant'
              }`}
            >
              CC {showCaptions ? 'On' : 'Off'}
            </button>
          </div>
        </section>

        <section className="xl:col-span-4 rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-4 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[20px] text-light-primary">
                auto_awesome
              </span>
              <h2 className="font-headline text-[16px] text-light-on-surface">
                AI Editing Assistant
              </h2>
            </div>
            <Button size="sm" disabled={isGeneratingPlan} onClick={handleGenerateAiEditPlan}>
              {isGeneratingPlan ? 'Analyzing…' : 'AI Edit Plan'}
            </Button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {AI_TOOLS.map((tool) => (
              <button
                key={tool.label}
                type="button"
                onClick={handleGenerateAiEditPlan}
                className="flex items-center gap-2 px-2.5 py-2 rounded-xl border border-light-surface-variant bg-light-surface-container-low hover:border-light-primary/50 text-left text-[12px] font-medium text-light-on-surface cursor-pointer"
              >
                <span className="material-symbols-outlined text-[17px] text-light-primary shrink-0">
                  {tool.icon}
                </span>
                <span className="truncate">{tool.label}</span>
              </button>
            ))}
          </div>

          {aiPlan && (
            <div className="p-3 rounded-xl bg-light-surface-container-low border border-light-primary/30 space-y-2 text-[12px]">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-light-on-surface">Structured AI Plan</span>
                <Button size="sm" onClick={handleApplyAiPlan}>
                  Apply Plan
                </Button>
              </div>
              <div className="text-light-on-surface-variant">
                • {aiPlan.usefulScenes[0]}
              </div>
              <div className="text-light-on-surface-variant">
                • {aiPlan.brollRecommendations[0]}
              </div>
            </div>
          )}

          {latestRenderJob && (
            <div className="p-3 rounded-xl bg-light-surface-container-low border border-light-surface-variant space-y-2 text-[12px]">
              <div className="flex items-center justify-between">
                <span className="font-mono font-semibold">
                  {latestRenderJob.resolution} • {latestRenderJob.aspectRatio}
                </span>
                <StatusBadge
                  label={latestRenderJob.status}
                  tone={latestRenderJob.status === 'COMPLETED' ? 'success' : 'info'}
                />
              </div>
              <ProgressBar value={latestRenderJob.progressPct} heightClass="h-1.5" />
              {latestRenderJob.status === 'COMPLETED' && (
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={handleApproveLatestRender}>
                    Approve Final Video
                  </Button>
                </div>
              )}
            </div>
          )}

          {queuedJobs.length > 0 && !latestRenderJob && (
            <div className="p-3 rounded-xl bg-light-surface-container-low border border-light-surface-variant space-y-2">
              <div className="text-[11.5px] font-semibold uppercase tracking-wide text-light-outline">
                Queued Export Specs ({queuedJobs.length})
              </div>
              {queuedJobs.slice(0, 1).map((job) => (
                <div key={job.id} className="text-[12px] flex items-center justify-between">
                  <span className="font-mono font-semibold">
                    {job.resolution} • {job.aspectRatio}
                  </span>
                  <StatusBadge label="Spec Saved" tone="warning" />
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Bottom Multi-Track Timeline */}
      <section className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 overflow-hidden">
        <div className="px-4 py-2.5 border-b border-light-surface-variant bg-light-surface-container-low flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSplitSelected}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-light-outline-variant/70 bg-light-surface-container-lowest text-[12px] font-medium cursor-pointer"
            >
              <span className="material-symbols-outlined text-[15px]">content_cut</span>
              <span>Split</span>
            </button>
            <button
              type="button"
              onClick={handleTrimSelected}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-light-outline-variant/70 bg-light-surface-container-lowest text-[12px] font-medium cursor-pointer"
            >
              <span className="material-symbols-outlined text-[15px]">crop</span>
              <span>Trim</span>
            </button>
            <button
              type="button"
              onClick={() => handleMoveSelected(-1)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-light-outline-variant/70 bg-light-surface-container-lowest text-[12px] font-medium cursor-pointer"
            >
              <span>Move Left</span>
            </button>
            <button
              type="button"
              onClick={() => handleMoveSelected(1)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-light-outline-variant/70 bg-light-surface-container-lowest text-[12px] font-medium cursor-pointer"
            >
              <span>Move Right</span>
            </button>
            <button
              type="button"
              onClick={handleToggleTransition}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-light-outline-variant/70 bg-light-surface-container-lowest text-[12px] font-medium cursor-pointer"
            >
              <span className="material-symbols-outlined text-[15px]">blur_on</span>
              <span>Transition</span>
            </button>
          </div>

          <div className="flex items-center gap-2 text-[12px] text-light-on-surface-variant">
            <span className="material-symbols-outlined text-[16px]">zoom_out</span>
            <input
              type="range"
              min={70}
              max={160}
              value={zoom}
              onChange={(e) => setZoom(Number(e.target.value))}
              className="w-28 accent-light-primary"
              aria-label="Timeline zoom"
            />
            <span className="font-mono w-10 text-right tabular-nums">{zoom}%</span>
          </div>
        </div>

        <div className="p-4 space-y-2.5 overflow-x-auto">
          <div className="relative min-w-[680px] space-y-2.5">
            <div
              className="absolute top-0 bottom-0 w-0.5 bg-light-primary z-10 pointer-events-none"
              style={{ left: `calc(140px + ${playhead * 0.78}%)` }}
            />
            <div className="flex items-center gap-3">
              <div className="w-[128px] shrink-0 text-[11.5px] font-mono font-semibold text-light-on-surface-variant">
                T1 • Subtitles
              </div>
              <div className="flex-1 h-9 rounded-lg bg-light-surface-container-low p-1 flex gap-2">
                {timeline.subtitles.map((cue, idx) => (
                  <div
                    key={`${cue}-${idx}`}
                    className="flex-1 rounded bg-warning-container text-on-warning-container text-[11px] font-medium px-2 flex items-center truncate"
                  >
                    {cue}
                  </div>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="w-[128px] shrink-0 text-[11.5px] font-mono font-semibold text-light-on-surface-variant">
                V2 • B-Roll
              </div>
              <div className="flex-1 h-9 rounded-lg bg-light-surface-container-low p-1 flex gap-1.5">
                {timeline.brollTrack.map((clip) => (
                  <div
                    key={clip.uid}
                    className="px-2.5 rounded bg-light-secondary-container text-light-on-secondary-container text-[11px] font-medium flex items-center truncate"
                  >
                    {clip.name} ({clip.startSec}s–{clip.endSec}s)
                  </div>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="w-[128px] shrink-0 text-[11.5px] font-mono font-semibold text-light-on-surface-variant">
                V1 • Video
              </div>
              <div className="flex-1 h-12 rounded-lg bg-light-surface-container-low p-1 flex gap-1.5">
                {timeline.videoTrack.map((clip) => (
                  <button
                    key={clip.uid}
                    type="button"
                    onClick={() => setSelectedTimelineUid(clip.uid)}
                    className={`flex-1 rounded-md text-[11.5px] font-medium px-2.5 flex items-center justify-between gap-1 truncate cursor-pointer border-2 ${
                      selectedTimelineUid === clip.uid
                        ? 'border-light-on-surface bg-light-primary text-light-on-primary'
                        : 'border-transparent bg-info text-on-info'
                    }`}
                  >
                    <span className="truncate">{clip.name}</span>
                    <span className="font-mono text-[10px] opacity-85 shrink-0">
                      {clip.startSec}–{clip.endSec}s • {clip.transition}
                    </span>
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="w-[128px] shrink-0 text-[11.5px] font-mono font-semibold text-light-on-surface-variant">
                A1 • Voiceover
              </div>
              <div className="flex-1 h-9 rounded-lg bg-light-surface-container-low p-1 flex gap-1.5">
                {timeline.voiceoverTrack.map((clip) => (
                  <div
                    key={clip.uid}
                    className="flex-1 h-full rounded bg-success-container text-on-success-container text-[11px] font-mono px-2.5 flex items-center gap-2 truncate"
                  >
                    <span className="material-symbols-outlined text-[15px]">graphic_eq</span>
                    <span>{clip.name}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="w-[128px] shrink-0 text-[11.5px] font-mono font-semibold text-light-on-surface-variant">
                A2 • Music
              </div>
              <div className="flex-1 h-8 rounded-lg bg-light-surface-container-low p-1 flex gap-1.5">
                {timeline.musicTrack.map((clip) => (
                  <div
                    key={clip.uid}
                    className="flex-1 h-full rounded bg-light-surface-container text-light-on-surface-variant text-[11px] font-mono px-2.5 flex items-center truncate"
                  >
                    {clip.name}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* AI Video Generation & Automated Production Dashboard */}
      <AiVideoGenerationPanel
        workspaceId={activeWorkspaceUuid}
        projectId={selectedProjectId || null}
        aspectRatio={ratio}
        onPreviewVideoUrl={(url) => setRenderedPreviewUrl(url)}
        onPlaceGeneratedAsset={(assetId, label, durationSec) => {
          commitTimeline({
            ...timeline,
            videoTrack: [
              ...timeline.videoTrack,
              {
                uid: `gen-${Date.now()}`,
                assetUuid: assetId,
                name: label,
                startSec: 0,
                endSec: durationSec,
                transition: 'fade',
              },
            ],
          });
          pushToast(`Placed "${label}" on V1 Video timeline`, 'success');
        }}
        onNotify={(msg, tone) => pushToast(msg, tone)}
      />

      {/* Export Configuration Modal */}
      {exportOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-light-scrim/45 backdrop-blur-[2px] p-4"
          onClick={() => setExportOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant shadow-2xl p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-headline text-[19px] text-light-on-surface">
                Export Job Configuration
              </h3>
              <button
                type="button"
                onClick={() => setExportOpen(false)}
                className="p-1 rounded-lg hover:bg-light-surface-container"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3 text-[13px]">
              <div>
                <label className="block text-[11.5px] font-semibold mb-1">Resolution</label>
                <select
                  value={resolution}
                  onChange={(e) => setResolution(e.target.value as ExportRes)}
                  className="w-full px-2.5 py-2 rounded-lg border border-light-outline-variant"
                >
                  <option value="480p">480p</option>
                  <option value="720p">720p</option>
                  <option value="1080p">1080p</option>
                  <option value="4K">4K</option>
                </select>
              </div>
              <div>
                <label className="block text-[11.5px] font-semibold mb-1">Frame Rate</label>
                <select
                  value={fps}
                  onChange={(e) => setFps(Number(e.target.value) as 24 | 30 | 60)}
                  className="w-full px-2.5 py-2 rounded-lg border border-light-outline-variant"
                >
                  <option value={24}>24 fps</option>
                  <option value={30}>30 fps</option>
                  <option value={60}>60 fps</option>
                </select>
              </div>
              <div>
                <label className="block text-[11.5px] font-semibold mb-1">Codec</label>
                <select
                  value={codec}
                  onChange={(e) => setCodec(e.target.value as 'H264' | 'HEVC')}
                  className="w-full px-2.5 py-2 rounded-lg border border-light-outline-variant"
                >
                  <option value="H264">H.264</option>
                  <option value="HEVC">H.265 / HEVC</option>
                </select>
              </div>
              <div>
                <label className="block text-[11.5px] font-semibold mb-1">Aspect Ratio</label>
                <select
                  value={ratio}
                  onChange={(e) => setRatio(e.target.value as AspectRatio)}
                  className="w-full px-2.5 py-2 rounded-lg border border-light-outline-variant"
                >
                  <option value="16:9">16:9</option>
                  <option value="9:16">9:16</option>
                  <option value="1:1">1:1</option>
                  <option value="4:5">4:5</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setExportOpen(false)}>
                Cancel
              </Button>
              <Button variant="secondary" onClick={() => setRoute('approval')}>
                Go to QA Review
              </Button>
              <Button disabled={isRendering} onClick={handleQueueExportSpec}>
                {isRendering ? 'Rendering…' : 'Render Export'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
