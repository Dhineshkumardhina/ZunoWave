import React, { useState } from 'react';
import { useApp } from '../context/AppContext';
import { IMAGES } from '../data/seedData';
import { SocialChannel } from '../types';
import { ImageWithFallback } from '../components/ImageWithFallback';
import { Button, Card, CardHeader, FieldLabel, Input, Modal, Select, StatusBadge, Textarea } from '../components/ui';

export const PublishingPage: React.FC = () => {
  const {
    socialChannels,
    scheduledPosts,
    addScheduledPost,
    deleteScheduledPost,
    reviewStatus,
    setRoute,
  } = useApp();

  const [deliverable, setDeliverable] = useState('Founders Uncut Ep. 12');
  const [channel, setChannel] = useState('YouTube');
  const [schedule, setSchedule] = useState('Dec 22, 10:00');
  const [caption, setCaption] = useState(
    'How lean startup teams organize 7-stage video production with human review checkpoints. #ZunoWave #ContentOps'
  );
  const [selectedChannel, setSelectedChannel] = useState<SocialChannel | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const isLocked = reviewStatus !== 'approved';

  const handleOpenConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    if (isLocked || !deliverable.trim() || !caption.trim()) return;
    setConfirmOpen(true);
  };

  const handleConfirmedSave = () => {
    addScheduledPost({
      deliverable: deliverable.trim(),
      channel,
      schedule,
      status: 'Draft',
      caption: caption.trim(),
      thumbnail: IMAGES.thumbPodcastSeries,
    });
    setConfirmOpen(false);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-headline text-[24px] text-light-on-surface">Publishing Center</h1>
        <p className="text-[13.5px] text-light-on-surface-variant">
          Prepare platform captions, review thumbnails, and stage local release plans before connecting OAuth.
        </p>
      </div>

      {/* Approval Gate & Honest Integration Banner */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div
          className={`p-4 rounded-2xl border flex items-start justify-between gap-3 text-[13px] ${
            isLocked
              ? 'bg-warning-container/60 border-warning/40 text-on-warning-container'
              : 'bg-success-container/60 border-success/40 text-on-success-container'
          }`}
        >
          <div className="flex items-start gap-2.5">
            <span className="material-symbols-outlined text-[20px] mt-0.5 shrink-0">
              {isLocked ? 'lock' : 'lock_open'}
            </span>
            <div>
              <div className="font-semibold">
                {isLocked
                  ? 'Publishing Locked — Human Approval Required'
                  : 'Human Approval Verified for Draft Queue'}
              </div>
              <div className="text-[12px] opacity-90 mt-0.5">
                {isLocked
                  ? 'Approve Founders Uncut Ep. 12 inside Review & Approval before staging new drafts.'
                  : 'Explicit user confirmation is still required before saving a draft release plan.'}
              </div>
            </div>
          </div>
          {isLocked && (
            <Button size="sm" variant="outline" onClick={() => setRoute('approval')}>
              Go to Review
            </Button>
          )}
        </div>

        <div className="p-4 rounded-2xl bg-info-container/60 border border-info/30 text-on-info-container flex items-start gap-2.5 text-[13px]">
          <span className="material-symbols-outlined text-[20px] mt-0.5 shrink-0">info</span>
          <div>
            <div className="font-semibold">Mock Social Integrations Only</div>
            <div className="text-[12px] opacity-90 mt-0.5">
              External accounts are not connected and no post is published to any real social
              platform from this prototype.
            </div>
          </div>
        </div>
      </div>

      {/* 5 Social Channel Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
        {socialChannels.map((ch) => (
          <Card key={ch.id} className="p-4 flex flex-col justify-between gap-3">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[14px] font-semibold text-light-on-surface">{ch.name}</span>
                <StatusBadge
                  label={ch.status}
                  tone={ch.status === 'OAuth Required' ? 'warning' : 'neutral'}
                />
              </div>
              <div className="text-[12px] text-light-on-surface-variant mt-1 truncate">
                {ch.handle}
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="w-full"
              onClick={() => setSelectedChannel(ch)}
            >
              Setup Requirements
            </Button>
          </Card>
        ))}
      </section>

      {/* 7/5 Split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <Card className="xl:col-span-7 overflow-hidden" padded={false}>
          <div className="px-5 py-4 border-b border-light-surface-variant">
            <CardHeader
              title="Draft Queue & Sample History"
              subtitle="Seeded entries are sample records for layout preview."
              className="mb-0"
            />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-light-surface-container-low border-b border-light-surface-variant text-[11px] uppercase tracking-wider text-light-on-surface-variant font-semibold">
                  <th className="py-3 px-4">Deliverable</th>
                  <th className="py-3 px-4">Channel</th>
                  <th className="py-3 px-4">Target Time</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-surface-variant text-[13px]">
                {scheduledPosts.map((post) => (
                  <tr key={post.id} className="hover:bg-light-surface-container-low/50">
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-3 min-w-[160px]">
                        <ImageWithFallback
                          src={post.thumbnail}
                          alt={post.deliverable}
                          className="h-9 w-14 rounded-md object-cover shrink-0"
                        />
                        <span className="font-semibold text-light-on-surface truncate">
                          {post.deliverable}
                        </span>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-light-on-surface-variant whitespace-nowrap">
                      {post.channel}
                    </td>
                    <td className="py-3 px-4 font-mono text-[12px] text-light-on-surface whitespace-nowrap">
                      {post.schedule}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <StatusBadge
                        label={post.status}
                        tone={post.status === 'Sample Published' ? 'info' : 'warning'}
                      />
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => deleteScheduledPost(post.id)}
                        className="text-[12px] text-light-error hover:underline cursor-pointer"
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
                {scheduledPosts.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-[13px] text-light-on-surface-variant">
                      Draft queue is empty.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>

        <Card className="xl:col-span-5">
          <CardHeader title="Caption & Draft Plan Composer" />
          <form onSubmit={handleOpenConfirm} className="space-y-4">
            <div className="aspect-video rounded-xl overflow-hidden bg-light-surface-container">
              <ImageWithFallback
                src={IMAGES.thumbPodcastSeries}
                alt="Thumbnail preview"
                className="w-full h-full object-cover"
              />
            </div>
            <div>
              <FieldLabel htmlFor="pub-deliverable">Deliverable</FieldLabel>
              <Input
                id="pub-deliverable"
                value={deliverable}
                onChange={(e) => setDeliverable(e.target.value)}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel htmlFor="pub-channel">Destination</FieldLabel>
                <Select
                  id="pub-channel"
                  value={channel}
                  onChange={(e) => setChannel(e.target.value)}
                >
                  <option>YouTube</option>
                  <option>Instagram</option>
                  <option>LinkedIn</option>
                  <option>TikTok</option>
                  <option>Facebook</option>
                </Select>
              </div>
              <div>
                <FieldLabel htmlFor="pub-schedule">Target Slot</FieldLabel>
                <Input
                  id="pub-schedule"
                  value={schedule}
                  onChange={(e) => setSchedule(e.target.value)}
                  className="font-mono"
                />
              </div>
            </div>
            <div>
              <FieldLabel htmlFor="pub-caption">Platform Caption</FieldLabel>
              <Textarea
                id="pub-caption"
                rows={3}
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                className="resize-none"
              />
            </div>
            <Button type="submit" disabled={isLocked} className="w-full" icon={isLocked ? 'lock' : 'bookmark_add'}>
              {isLocked ? 'Locked Until Approved in QA' : 'Review & Save Draft Plan'}
            </Button>
          </form>
        </Card>
      </div>

      {/* Explicit Confirmation Modal */}
      <Modal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Confirm Local Draft Plan"
        subtitle="Explicit human confirmation before queuing"
        size="sm"
      >
        <div className="space-y-3 text-[13px] text-light-on-surface-variant">
          <p>
            Stage <strong className="text-light-on-surface">{deliverable}</strong> for{' '}
            <strong className="text-light-on-surface">{channel}</strong> targeting{' '}
            <span className="font-mono">{schedule}</span>?
          </p>
          <p className="text-[12px] bg-light-surface-container-low p-3 rounded-lg">
            No real post will be published externally. This saves a local draft record only.
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleConfirmedSave}>Confirm Draft Plan</Button>
          </div>
        </div>
      </Modal>

      {/* Integration Requirements Modal */}
      <Modal
        open={Boolean(selectedChannel)}
        onClose={() => setSelectedChannel(null)}
        title={selectedChannel ? `${selectedChannel.name} Integration` : ''}
        subtitle="External OAuth required before live publishing"
        size="sm"
      >
        {selectedChannel && (
          <div className="space-y-4 text-[13px] text-light-on-surface-variant">
            <div className="flex items-center justify-between py-2 border-b border-light-surface-variant">
              <span>Current Status</span>
              <StatusBadge
                label={selectedChannel.status}
                tone={selectedChannel.status === 'OAuth Required' ? 'warning' : 'neutral'}
              />
            </div>
            <p className="leading-relaxed">{selectedChannel.integrationNote}</p>
            <div className="flex justify-end">
              <Button onClick={() => setSelectedChannel(null)}>Close</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
