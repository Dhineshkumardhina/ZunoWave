import React, { useState } from 'react';
import { useApp } from '../context/AppContext';
import { useCreateProjectMutation } from '../hooks/useDomainQueries';

export const CreateProjectModal: React.FC = () => {
  const {
    createProjectModalOpen,
    setCreateProjectModalOpen,
    createProject,
    activeWorkspaceUuid,
    setSelectedProjectId,
    setRoute,
    pushToast,
  } = useApp();
  const createMutation = useCreateProjectMutation(activeWorkspaceUuid);

  const [title, setTitle] = useState('');
  const [format, setFormat] = useState('Product Video');
  const [platform, setPlatform] = useState('YouTube 16:9');
  const [ratio, setRatio] = useState('16:9');
  const [language, setLanguage] = useState('English');
  const [audience, setAudience] = useState('Tech Early Adopters');
  const [objective, setObjective] = useState('Product Pre-Orders');
  const [brief, setBrief] = useState('');
  const [openAfter, setOpenAfter] = useState(true);

  if (!createProjectModalOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || createMutation.isPending) return;

    if (activeWorkspaceUuid) {
      try {
        const { project } = await createMutation.mutateAsync({
          title: title.trim(),
          format,
          category: format,
          platform,
          ratio,
          language,
          brief: brief.trim() || undefined,
        });
        setSelectedProjectId(project.id);
        pushToast(`Created "${project.title}"`, 'success');
        setTitle('');
        setBrief('');
        setCreateProjectModalOpen(false);
        if (openAfter) setRoute('projects');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Failed to create project.', 'error');
      }
      return;
    }

    createProject({
      title,
      format,
      platform,
      ratio,
      language,
      audience,
      objective,
      brief,
      openAfter,
    });
    setTitle('');
    setBrief('');
    setCreateProjectModalOpen(false);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-light-scrim/45 backdrop-blur-[2px] p-4"
      onClick={() => setCreateProjectModalOpen(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-project-title"
        className="w-full max-w-xl rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-light-surface-variant flex items-center justify-between">
          <div>
            <h2 id="create-project-title" className="font-headline text-[19px] text-light-on-surface">
              Create New Project
            </h2>
            <p className="text-[12.5px] text-light-on-surface-variant">
              Initialize brief parameters for the 7-stage ZunoWave AI production pipeline.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setCreateProjectModalOpen(false)}
            className="p-1.5 rounded-lg hover:bg-light-surface-container text-light-on-surface-variant"
            aria-label="Close modal"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div>
            <label className="block text-[12px] font-semibold text-light-on-surface mb-1">
              Project Title
            </label>
            <input
              type="text"
              required
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Q1 Product Keynote Highlights"
              className="w-full px-3 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-[13.5px] text-light-on-surface focus:outline-none focus:border-light-primary"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-[12px] font-semibold text-light-on-surface mb-1">
                Content Format
              </label>
              <select
                value={format}
                onChange={(e) => setFormat(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-[13px] text-light-on-surface focus:outline-none focus:border-light-primary"
              >
                <option>Product Video</option>
                <option>YouTube Deep-Dive</option>
                <option>Video Podcast</option>
                <option>Social Campaign</option>
                <option>Explainer</option>
                <option>Promotional</option>
              </select>
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-light-on-surface mb-1">
                Target Platform
              </label>
              <select
                value={platform}
                onChange={(e) => setPlatform(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-[13px] text-light-on-surface focus:outline-none focus:border-light-primary"
              >
                <option>YouTube 16:9</option>
                <option>Reels & TikTok</option>
                <option>LinkedIn</option>
                <option>Multi-Channel</option>
                <option>YouTube Shorts</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div>
              <label className="block text-[12px] font-semibold text-light-on-surface mb-1">
                Aspect Ratio
              </label>
              <select
                value={ratio}
                onChange={(e) => setRatio(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-[13px] text-light-on-surface focus:outline-none focus:border-light-primary"
              >
                <option>16:9</option>
                <option>9:16</option>
                <option>1:1</option>
                <option>4:5</option>
              </select>
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-light-on-surface mb-1">
                Language
              </label>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-[13px] text-light-on-surface focus:outline-none focus:border-light-primary"
              >
                <option>English</option>
                <option>Spanish</option>
                <option>French</option>
                <option>German</option>
                <option>Japanese</option>
              </select>
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-light-on-surface mb-1">
                Objective
              </label>
              <input
                type="text"
                value={objective}
                onChange={(e) => setObjective(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-[13px] text-light-on-surface focus:outline-none focus:border-light-primary"
              />
            </div>
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-light-on-surface mb-1">
              Target Audience
            </label>
            <input
              type="text"
              value={audience}
              onChange={(e) => setAudience(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-[13px] text-light-on-surface focus:outline-none focus:border-light-primary"
            />
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-light-on-surface mb-1">
              Production Brief
            </label>
            <textarea
              rows={3}
              value={brief}
              onChange={(e) => setBrief(e.target.value)}
              placeholder="Summarize key message, visual references, and call-to-action…"
              className="w-full px-3 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-[13px] text-light-on-surface focus:outline-none focus:border-light-primary resize-none"
            />
          </div>

          <label className="flex items-center gap-2 text-[12.5px] text-light-on-surface-variant cursor-pointer">
            <input
              type="checkbox"
              checked={openAfter}
              onChange={(e) => setOpenAfter(e.target.checked)}
              className="rounded border-light-outline-variant accent-light-primary"
            />
            <span>Open project workspace immediately after creation</span>
          </label>

          <div className="pt-2 flex items-center justify-end gap-2.5 border-t border-light-surface-variant">
            <button
              type="button"
              onClick={() => setCreateProjectModalOpen(false)}
              className="px-4 py-2 rounded-lg border border-light-outline-variant text-[13px] font-medium text-light-on-surface hover:bg-light-surface-container-low"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-light-primary hover:bg-light-primary-container text-light-on-primary text-[13px] font-medium inline-flex items-center gap-1.5"
            >
              <span className="material-symbols-outlined text-[17px]">rocket_launch</span>
              <span>Create Project</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
