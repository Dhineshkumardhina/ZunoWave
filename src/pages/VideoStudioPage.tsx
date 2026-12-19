import React, { useEffect, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import { IMAGES } from '../data/seedData';
import { VideoExportJobSpec } from '../types';
import { videoProcessingService } from '../services/videoProcessingService';
import { ImageWithFallback } from '../components/ImageWithFallback';
import { Button, StatusBadge } from '../components/ui';

type AspectRatio = '16:9' | '9:16' | '1:1' | '4:5';
type MediaTab = 'All Clips' | 'B-Roll' | 'Audio' | 'Captions';

interface MediaClip {
  id: string;
  name: string;
  dur: string;
  tag: MediaTab;
  thumb: string;
  localUrl?: string;
}

const INITIAL_CLIPS: MediaClip[] = [
  { id: 'clip-1', name: 'Hardware_Hero_4K.mp4', dur: '00:18', tag: 'B-Roll', thumb: IMAGES.thumbProductLaunch },
  { id: 'clip-2', name: 'Studio_Desk_Dolly.mp4', dur: '00:24', tag: 'B-Roll', thumb: IMAGES.thumbAiDocumentary },
  { id: 'clip-3', name: 'Founders_Ep12_Cut.mp4', dur: '00:32', tag: 'All Clips', thumb: IMAGES.thumbPodcastSeries },
  { id: 'clip-4', name: 'Brand_Outro_Card.mp4', dur: '00:12', tag: 'Captions', thumb: IMAGES.thumbBrandCampaign },
];

const AI_TOOLS = [
  { label: 'Auto Cut Silences', icon: 'content_cut' },
  { label: 'Smart B-Roll Match', icon: 'movie_filter' },
  { label: 'Dynamic Captions', icon: 'subtitles' },
  { label: 'Color Grade Studio', icon: 'palette' },
  { label: 'Voice Sync Align', icon: 'sync' },
  { label: 'Motion Punch-In', icon: 'zoom_in' },
  { label: 'Remove Fillers', icon: 'auto_fix_high' },
  { label: 'Transition Polish', icon: 'blur_on' },
];

export const VideoStudioPage: React.FC = () => {
  const { setRoute, pushToast } = useApp();
  const fileRef = useRef<HTMLInputElement>(null);
  const objectUrlsRef = useRef<Set<string>>(new Set());

  const [clips, setClips] = useState<MediaClip[]>(INITIAL_CLIPS);
  const [ratio, setRatio] = useState<AspectRatio>('16:9');
  const [mediaTab, setMediaTab] = useState<MediaTab>('All Clips');
  const [selectedClipId, setSelectedClipId] = useState('clip-1');
  const [playing, setPlaying] = useState(false);
  const [playhead, setPlayhead] = useState(32);
  const [zoom, setZoom] = useState(110);
  const [showCaptions, setShowCaptions] = useState(true);

  const [exportOpen, setExportOpen] = useState(false);
  const [resolution, setResolution] = useState<'1080p' | '4K UHD'>('4K UHD');
  const [fps, setFps] = useState<30 | 60>(60);
  const [codec, setCodec] = useState<'H.264' | 'H.265 / HEVC' | 'ProRes 422'>('H.264');
  const [container, setContainer] = useState<'MP4' | 'MOV'>('MP4');
  const [queuedJobs, setQueuedJobs] = useState<VideoExportJobSpec[]>([]);

  const selectedClip = clips.find((c) => c.id === selectedClipId) ?? clips[0];
  const visibleClips =
    mediaTab === 'All Clips' ? clips : clips.filter((c) => c.tag === mediaTab);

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
      tag: 'All Clips',
      thumb: isVideo ? IMAGES.thumbProductLaunch : url,
      localUrl: isVideo ? url : undefined,
    };
    setClips((prev) => {
      const existing = prev.find((c) => c.name === file.name && (c.localUrl || c.thumb.startsWith('blob:')));
      if (existing) {
        const oldUrl = existing.localUrl ?? (existing.thumb.startsWith('blob:') ? existing.thumb : undefined);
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

  const handleQueueExportSpec = () => {
    const spec = videoProcessingService.createExportJobSpec({
      projectTitle: 'Q4 Hardware Launch Film',
      resolution,
      aspectRatio: ratio,
      fps,
      codec,
      container,
      burnCaptions: showCaptions,
    });
    setQueuedJobs((prev) => [spec, ...prev]);
    setExportOpen(false);
    pushToast('Export job spec saved — FFmpeg backend not connected yet', 'warning');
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
            Q4 Hardware Launch Film • Client-side preview & FFmpeg job specification UI
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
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

      {/* Honest Processing Boundary Banner */}
      <div className="px-4 py-2.5 rounded-xl bg-info-container/60 border border-info/30 text-on-info-container text-[12.5px] flex items-center gap-2">
        <span className="material-symbols-outlined text-[18px] shrink-0">info</span>
        <span>
          FFmpeg rendering backend is <strong>not connected</strong>. Timeline edits, uploads, and
          export specs operate locally in the browser without claiming rendered outputs.
        </span>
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
          <div className="space-y-2.5 overflow-y-auto max-h-[300px]">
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
              {selectedClip.localUrl ? (
                <video
                  src={selectedClip.localUrl}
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
              {showCaptions && !selectedClip.localUrl && (
                <div className="absolute inset-x-4 bottom-4 flex justify-center">
                  <span className="px-3 py-1 rounded-md bg-light-scrim/75 text-light-on-primary text-[12.5px] font-semibold text-center leading-snug">
                    Seven specialized AI agents keep you in creative control.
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
          <div className="flex items-center gap-2">
            <span className="material-symbols-outlined text-[20px] text-light-primary">
              auto_awesome
            </span>
            <h2 className="font-headline text-[16px] text-light-on-surface">
              AI Editing Controls (UI Mock)
            </h2>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {AI_TOOLS.map((tool) => (
              <button
                key={tool.label}
                type="button"
                onClick={() =>
                  pushToast(`Queued "${tool.label}" instruction (FFmpeg worker pending)`, 'info')
                }
                className="flex items-center gap-2 px-2.5 py-2 rounded-xl border border-light-surface-variant bg-light-surface-container-low hover:border-light-primary/50 text-left text-[12px] font-medium text-light-on-surface cursor-pointer"
              >
                <span className="material-symbols-outlined text-[17px] text-light-primary shrink-0">
                  {tool.icon}
                </span>
                <span className="truncate">{tool.label}</span>
              </button>
            ))}
          </div>

          {queuedJobs.length > 0 && (
            <div className="p-3 rounded-xl bg-light-surface-container-low border border-light-surface-variant space-y-2">
              <div className="text-[11.5px] font-semibold uppercase tracking-wide text-light-outline">
                Queued Export Specs ({queuedJobs.length})
              </div>
              {queuedJobs.slice(0, 2).map((job) => (
                <div key={job.id} className="text-[12px] space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-light-on-surface">
                      {job.resolution} • {job.aspectRatio} • {job.container}
                    </span>
                    <StatusBadge label="Pending Backend" tone="warning" />
                  </div>
                  <div className="text-[11px] text-light-on-surface-variant">
                    {job.codec} • {job.fps}fps • Captions {job.burnCaptions ? 'On' : 'Off'}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Bottom Timeline */}
      <section className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 overflow-hidden">
        <div className="px-4 py-2.5 border-b border-light-surface-variant bg-light-surface-container-low flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {[
              { label: 'Split', icon: 'content_cut' },
              { label: 'Trim', icon: 'crop' },
              { label: 'Captions', icon: 'subtitles' },
            ].map((tb) => (
              <button
                key={tb.label}
                type="button"
                onClick={() =>
                  tb.label === 'Captions'
                    ? setShowCaptions((c) => !c)
                    : pushToast(`${tb.label} marker set at playhead (mock UI)`, 'info')
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-light-outline-variant/70 bg-light-surface-container-lowest text-[12px] font-medium cursor-pointer"
              >
                <span className="material-symbols-outlined text-[15px]">{tb.icon}</span>
                <span>{tb.label}</span>
              </button>
            ))}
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
                <div className="w-[26%] rounded bg-warning-container text-on-warning-container text-[11px] font-medium px-2 flex items-center truncate">
                  "Most teams spend 14h…"
                </div>
                <div className="w-[34%] rounded bg-warning-container text-on-warning-container text-[11px] font-medium px-2 flex items-center truncate">
                  "Seven specialized AI agents…"
                </div>
                <div className="w-[25%] rounded bg-warning-container text-on-warning-container text-[11px] font-medium px-2 flex items-center truncate">
                  "Live retention benchmark"
                </div>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="w-[128px] shrink-0 text-[11.5px] font-mono font-semibold text-light-on-surface-variant">
                V1 • Video
              </div>
              <div className="flex-1 h-12 rounded-lg bg-light-surface-container-low p-1 flex gap-1.5">
                <div className="w-[30%] rounded-md bg-light-primary text-light-on-primary text-[11.5px] font-medium px-2.5 flex items-center truncate">
                  Hardware_Hero_4K.mp4
                </div>
                <div className="w-[32%] rounded-md bg-info text-on-info text-[11.5px] font-medium px-2.5 flex items-center truncate">
                  Studio_Desk_Dolly.mp4
                </div>
                <div className="w-[38%] rounded-md bg-light-secondary text-light-on-secondary text-[11.5px] font-medium px-2.5 flex items-center truncate">
                  Founders_Ep12_Cut.mp4
                </div>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="w-[128px] shrink-0 text-[11.5px] font-mono font-semibold text-light-on-surface-variant">
                A1 • Voiceover
              </div>
              <div className="flex-1 h-9 rounded-lg bg-light-surface-container-low p-1">
                <div className="w-[92%] h-full rounded bg-success-container text-on-success-container text-[11px] font-mono px-2.5 flex items-center gap-2 truncate">
                  <span className="material-symbols-outlined text-[15px]">graphic_eq</span>
                  <span>VO_Hardware_Launch_Master.wav (-14.0 LUFS)</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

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
                  onChange={(e) => setResolution(e.target.value as '1080p' | '4K UHD')}
                  className="w-full px-2.5 py-2 rounded-lg border border-light-outline-variant"
                >
                  <option>1080p</option>
                  <option>4K UHD</option>
                </select>
              </div>
              <div>
                <label className="block text-[11.5px] font-semibold mb-1">Frame Rate</label>
                <select
                  value={fps}
                  onChange={(e) => setFps(Number(e.target.value) as 30 | 60)}
                  className="w-full px-2.5 py-2 rounded-lg border border-light-outline-variant"
                >
                  <option value={30}>30 fps</option>
                  <option value={60}>60 fps</option>
                </select>
              </div>
              <div>
                <label className="block text-[11.5px] font-semibold mb-1">Codec</label>
                <select
                  value={codec}
                  onChange={(e) => setCodec(e.target.value as 'H.264' | 'H.265 / HEVC' | 'ProRes 422')}
                  className="w-full px-2.5 py-2 rounded-lg border border-light-outline-variant"
                >
                  <option>H.264</option>
                  <option>H.265 / HEVC</option>
                  <option>ProRes 422</option>
                </select>
              </div>
              <div>
                <label className="block text-[11.5px] font-semibold mb-1">Container</label>
                <select
                  value={container}
                  onChange={(e) => setContainer(e.target.value as 'MP4' | 'MOV')}
                  className="w-full px-2.5 py-2 rounded-lg border border-light-outline-variant"
                >
                  <option>MP4</option>
                  <option>MOV</option>
                </select>
              </div>
            </div>
            <div className="p-3 rounded-lg bg-warning-container/60 text-on-warning-container text-[12px]">
              FFmpeg backend is not connected yet. Saving creates a job specification only and does
              not render a video file.
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setExportOpen(false)}>
                Cancel
              </Button>
              <Button variant="secondary" onClick={() => setRoute('approval')}>
                Go to QA Review
              </Button>
              <Button onClick={handleQueueExportSpec}>Queue Job Spec</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
