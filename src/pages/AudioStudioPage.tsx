import React, { useEffect, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import { AudioFileItem } from '../types';
import { AudioJobTicket, audioProcessingService } from '../services/audioProcessingService';
import { Button, StatusBadge } from '../components/ui';

const WAVE_BARS = [
  24, 48, 36, 72, 60, 40, 88, 66, 30, 52, 84, 92, 46, 62, 34, 78, 56, 42, 95, 70, 38, 64, 80, 50,
  28, 74, 86, 44, 58, 90, 60, 36, 68, 82, 48, 32, 76, 64, 40, 54,
];

const INITIAL_AUDIO_FILES: AudioFileItem[] = [
  {
    id: 'aud-1',
    name: 'VO_Founders_Ep12_Master.wav',
    meta: '48 kHz • 24-bit • -14.0 LUFS',
    durationLabel: '02:14',
    status: 'Seed Sample',
  },
  {
    id: 'aud-2',
    name: 'Modern_Pulse_Ambient.mp3',
    meta: '112 BPM • Background bed',
    durationLabel: '02:30',
    status: 'Seed Sample',
  },
];

export const AudioStudioPage: React.FC = () => {
  const { setRoute, pushToast } = useApp();
  const fileRef = useRef<HTMLInputElement>(null);
  const objectUrlsRef = useRef<Set<string>>(new Set());

  const [files, setFiles] = useState<AudioFileItem[]>(INITIAL_AUDIO_FILES);
  const [selectedId, setSelectedId] = useState('aud-1');
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(28);
  const [noiseReduction, setNoiseReduction] = useState(true);
  const [voiceIsolation, setVoiceIsolation] = useState(true);
  const [loudnessNorm, setLoudnessNorm] = useState(true);
  const [voiceVolume, setVoiceVolume] = useState(88);
  const [bedLevel, setBedLevel] = useState(24);
  const [voiceProfile, setVoiceProfile] = useState('Maya — Studio Executive (Warm)');
  const [voText, setVoText] = useState(
    'Most teams spend fourteen hours turning one product brief into a single video. ZunoWave keeps you in creative control.'
  );
  const [jobs, setJobs] = useState<AudioJobTicket[]>([]);

  const selectedFile = files.find((f) => f.id === selectedId) ?? files[0];

  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      setProgress((p) => (p >= 100 ? 0 : p + 2));
    }, 180);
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
    const url = URL.createObjectURL(file);
    objectUrlsRef.current.add(url);
    const item: AudioFileItem = {
      id: `aud-${Date.now()}`,
      name: file.name,
      meta: `${(file.size / (1024 * 1024)).toFixed(2)} MB • Local browser upload`,
      durationLabel: 'Local',
      url,
      status: 'Local Upload',
    };
    setFiles((prev) => {
      const existing = prev.find((f) => f.name === file.name && f.url);
      if (existing?.url) {
        URL.revokeObjectURL(existing.url);
        objectUrlsRef.current.delete(existing.url);
        return [item, ...prev.filter((f) => f.id !== existing.id)];
      }
      return [item, ...prev];
    });
    setSelectedId(item.id);
    pushToast(`Uploaded "${file.name}" for local preview`, 'success');
    e.target.value = '';
  };

  const handleQueueEnhancement = () => {
    const ticket = audioProcessingService.queueEnhancement(selectedFile.name, {
      noiseReduction,
      voiceIsolation,
      loudnessNormalization: loudnessNorm,
      voiceVolume,
      musicBedLevel: bedLevel,
    });
    setJobs((prev) => [ticket, ...prev]);
    pushToast('Audio enhancement queued (mock processing state)', 'info');
  };

  const handleQueueVoiceover = () => {
    const ticket = audioProcessingService.queueVoiceover(voiceProfile, voText.length);
    setJobs((prev) => [ticket, ...prev]);
    pushToast('Voiceover draft queued (mock processing state)', 'info');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="font-headline text-[24px] text-light-on-surface">Audio Studio</h1>
          <p className="text-[13.5px] text-light-on-surface-variant">
            Upload local audio tracks, inspect waveforms, and configure voice enhancement passes.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            ref={fileRef}
            type="file"
            accept="audio/*"
            onChange={handleUpload}
            className="hidden"
          />
          <Button variant="outline" icon="upload_file" onClick={() => fileRef.current?.click()}>
            Upload Audio
          </Button>
          <Button
            icon="sync"
            onClick={() => {
              pushToast('Track selection referenced in Video Studio Track A1', 'info');
              setRoute('video');
            }}
          >
            Sync to Video
          </Button>
        </div>
      </div>

      {/* Honest Processing Banner */}
      <div className="px-4 py-2.5 rounded-xl bg-info-container/60 border border-info/30 text-on-info-container text-[12.5px] flex items-center gap-2">
        <span className="material-symbols-outlined text-[18px] shrink-0">info</span>
        <span>
          Backend audio DSP and voiceover synthesis are not connected yet. Queued enhancements show
          <strong> mock processing states</strong>. Uploaded audio files play natively in your
          browser.
        </span>
      </div>

      {/* Waveform Preview & File Manager */}
      <section className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setPlaying((p) => !p)}
              className="h-11 w-11 rounded-full bg-light-primary hover:bg-light-primary-container text-light-on-primary flex items-center justify-center shrink-0 cursor-pointer"
              aria-label={playing ? 'Pause audio' : 'Play audio'}
            >
              <span className="material-symbols-outlined text-[24px]">
                {playing ? 'pause' : 'play_arrow'}
              </span>
            </button>
            <div>
              <div className="font-mono text-[14px] font-semibold text-light-on-surface">
                {selectedFile.name}
              </div>
              <div className="font-mono text-[12px] text-light-on-surface-variant">
                {selectedFile.meta}
              </div>
            </div>
          </div>
          <StatusBadge
            label={selectedFile.status}
            tone={selectedFile.status === 'Local Upload' ? 'success' : 'primary'}
          />
        </div>

        {selectedFile.url ? (
          <audio controls src={selectedFile.url} className="w-full" />
        ) : (
          <div
            className="h-24 flex items-end gap-1.5 px-2 py-3 rounded-xl bg-light-surface-container-low cursor-pointer"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const pct = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
              setProgress(Math.round(pct));
            }}
          >
            {WAVE_BARS.map((h, idx) => {
              const barPct = ((idx + 1) / WAVE_BARS.length) * 100;
              return (
                <div
                  key={idx}
                  className={`flex-1 rounded-full transition-colors ${
                    barPct <= progress ? 'bg-light-primary' : 'bg-light-outline-variant'
                  }`}
                  style={{ height: `${h}%` }}
                />
              );
            })}
          </div>
        )}

        <div className="flex flex-wrap gap-2 pt-2 border-t border-light-surface-variant">
          {files.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setSelectedId(f.id)}
              className={`px-3 py-1.5 rounded-lg border text-[12px] font-medium cursor-pointer ${
                selectedId === f.id
                  ? 'border-light-primary bg-light-secondary-container/45 text-light-on-surface'
                  : 'border-light-surface-variant text-light-on-surface-variant hover:bg-light-surface-container-low'
              }`}
            >
              {f.name}
            </button>
          ))}
        </div>
      </section>

      {/* 3-Column Studio Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <section className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-5 space-y-4">
          <h2 className="font-headline text-[17px] text-light-on-surface">
            AI Audio Enhancement
          </h2>
          <div className="space-y-3">
            {[
              { label: 'Adaptive Noise Reduction', val: noiseReduction, set: setNoiseReduction },
              { label: 'Neural Voice Isolation', val: voiceIsolation, set: setVoiceIsolation },
              { label: 'Auto Loudness (-14 LUFS)', val: loudnessNorm, set: setLoudnessNorm },
            ].map((item) => (
              <label
                key={item.label}
                className="flex items-center justify-between p-3 rounded-xl bg-light-surface-container-low cursor-pointer"
              >
                <span className="text-[13px] font-medium text-light-on-surface">{item.label}</span>
                <input
                  type="checkbox"
                  checked={item.val}
                  onChange={(e) => item.set(e.target.checked)}
                  className="h-4 w-4 accent-light-primary"
                />
              </label>
            ))}
          </div>
          <div>
            <div className="flex justify-between text-[12px] mb-1">
              <span className="font-semibold text-light-on-surface">Voice Volume</span>
              <span className="font-mono text-light-primary tabular-nums">{voiceVolume}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={voiceVolume}
              onChange={(e) => setVoiceVolume(Number(e.target.value))}
              className="w-full accent-light-primary"
            />
          </div>
          <Button variant="secondary" className="w-full" onClick={handleQueueEnhancement}>
            Queue Enhancement (Mock)
          </Button>
        </section>

        <section className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-5 space-y-4">
          <h2 className="font-headline text-[17px] text-light-on-surface">
            Voiceover Settings
          </h2>
          <div>
            <label className="block text-[12px] font-semibold mb-1">Voice Profile</label>
            <select
              value={voiceProfile}
              onChange={(e) => setVoiceProfile(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-low text-[13px]"
            >
              <option>Maya — Studio Executive (Warm)</option>
              <option>Devon — Documentary Narrator</option>
              <option>Sora — Tech Product Launch</option>
            </select>
          </div>
          <div>
            <label className="block text-[12px] font-semibold mb-1">Narration Line</label>
            <textarea
              rows={4}
              value={voText}
              onChange={(e) => setVoText(e.target.value)}
              className="w-full p-3 rounded-xl border border-light-outline-variant bg-light-surface-container-low/50 text-[13px] resize-none"
            />
          </div>
          <Button className="w-full" onClick={handleQueueVoiceover}>
            Queue Voiceover Draft (Mock)
          </Button>
        </section>

        <section className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-5 space-y-4">
          <h2 className="font-headline text-[17px] text-light-on-surface">
            Processing Queue ({jobs.length})
          </h2>
          <div className="pt-1">
            <div className="flex justify-between text-[12px] mb-1">
              <span className="font-semibold text-light-on-surface">Music Bed Level</span>
              <span className="font-mono text-light-primary tabular-nums">{bedLevel}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={bedLevel}
              onChange={(e) => setBedLevel(Number(e.target.value))}
              className="w-full accent-light-primary"
            />
          </div>
          {jobs.length === 0 ? (
            <p className="text-[12.5px] text-light-on-surface-variant bg-light-surface-container-low p-3.5 rounded-xl">
              No queued mock jobs yet. Configure enhancement or voiceover settings to test the queue
              interface.
            </p>
          ) : (
            <div className="space-y-2 max-h-52 overflow-y-auto">
              {jobs.map((job) => (
                <div
                  key={job.id}
                  className="p-3 rounded-xl bg-light-surface-container-low border border-light-surface-variant text-[12px] space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold truncate">{job.fileName}</span>
                    <StatusBadge label="Mock Queued" tone="warning" />
                  </div>
                  <div className="text-light-on-surface-variant">{job.summary}</div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
