import React, { useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import { IMAGES } from '../data/seedData';
import { AssetCategory } from '../types';
import { ImageWithFallback } from '../components/ImageWithFallback';

const CATEGORIES: ('All Assets' | AssetCategory)[] = [
  'All Assets',
  'Videos',
  'Images',
  'Audio',
  'Thumbnails',
  'Brand Assets',
];

export const AssetLibraryPage: React.FC = () => {
  const { assets, assetFolders, addAsset } = useApp();
  const [category, setCategory] = useState<'All Assets' | AssetCategory>('All Assets');
  const [folderFilter, setFolderFilter] = useState<string | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCat, setNewCat] = useState<AssetCategory>('Videos');
  const [newFolder, setNewFolder] = useState('fld-1');

  const filtered = useMemo(() => {
    return assets.filter((item) => {
      if (category !== 'All Assets' && item.category !== category) return false;
      if (folderFilter && item.folderId !== folderFilter) return false;
      return true;
    });
  }, [assets, category, folderFilter]);

  const handleUpload = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    addAsset({
      name: newName.trim(),
      meta: `${newCat} • Studio Upload`,
      category: newCat,
      folderId: newFolder,
      status: 'Approved',
      thumbnail:
        newCat === 'Audio'
          ? IMAGES.thumbPodcastSeries
          : newCat === 'Thumbnails'
            ? IMAGES.thumbAiDocumentary
            : newCat === 'Brand Assets'
              ? IMAGES.thumbBrandCampaign
              : IMAGES.thumbProductLaunch,
    });
    setNewName('');
    setUploadOpen(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="font-headline text-[24px] text-light-on-surface">Asset Library</h1>
          <p className="text-[13.5px] text-light-on-surface-variant">
            Centralized 4K footage, AI B-roll, mastered audio, thumbnails, and approved brand kits.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setUploadOpen(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-light-primary hover:bg-light-primary-container text-light-on-primary text-[13px] font-medium whitespace-nowrap"
        >
          <span className="material-symbols-outlined text-[18px]">cloud_upload</span>
          <span>Upload Asset</span>
        </button>
      </div>

      {/* Category Filter Chips */}
      <div className="flex flex-wrap items-center gap-2">
        {CATEGORIES.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setCategory(cat)}
            className={`px-3 py-1.5 rounded-full text-[12.5px] font-medium border whitespace-nowrap transition-colors ${
              category === cat
                ? 'bg-light-primary text-light-on-primary border-light-primary'
                : 'bg-light-surface-container-lowest text-light-on-surface-variant border-light-outline-variant/70 hover:border-light-primary/40'
            }`}
          >
            {cat}
          </button>
        ))}
        {folderFilter && (
          <button
            type="button"
            onClick={() => setFolderFilter(null)}
            className="px-3 py-1.5 rounded-full text-[12px] font-semibold bg-light-secondary-container text-light-on-secondary-container inline-flex items-center gap-1"
          >
            <span>Clear folder filter</span>
            <span className="material-symbols-outlined text-[14px]">close</span>
          </button>
        )}
      </div>

      {/* 4 Folder Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {assetFolders.map((folder) => {
          const active = folderFilter === folder.id;
          return (
            <button
              key={folder.id}
              type="button"
              onClick={() => setFolderFilter(active ? null : folder.id)}
              className={`p-4 rounded-2xl border text-left transition-all flex items-center gap-3.5 ${
                active
                  ? 'bg-light-secondary-container/60 border-light-primary'
                  : 'bg-light-surface-container-lowest border-light-outline-variant/60 hover:border-light-primary/40'
              }`}
            >
              <div className="h-11 w-11 rounded-xl bg-light-secondary-container text-light-primary flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[24px] material-symbols-filled">
                  folder
                </span>
              </div>
              <div className="min-w-0">
                <div className="text-[13.5px] font-semibold text-light-on-surface truncate">
                  {folder.name}
                </div>
                <div className="text-[12px] font-mono text-light-on-surface-variant tabular-nums">
                  {folder.fileCount} files • {folder.size}
                </div>
              </div>
            </button>
          );
        })}
      </section>

      {/* Asset Cards Grid */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {filtered.map((asset) => {
          const badge =
            asset.status === 'Approved'
              ? 'bg-success-container text-on-success-container'
              : asset.status === 'AI Gen'
                ? 'bg-light-secondary-container text-light-on-secondary-container'
                : asset.status === 'Mastered'
                  ? 'bg-info-container text-on-info-container'
                  : 'bg-warning-container text-on-warning-container';
          return (
            <div
              key={asset.id}
              className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 overflow-hidden hover:border-light-primary/40 transition-colors"
            >
              <div className="aspect-video relative bg-light-surface-container">
                <ImageWithFallback
                  src={asset.thumbnail}
                  alt={asset.name}
                  className="w-full h-full object-cover"
                />
                <span
                  className={`absolute top-2.5 right-2.5 px-2 py-0.5 rounded-full text-[10.5px] font-semibold ${badge}`}
                >
                  {asset.status}
                </span>
              </div>
              <div className="p-3.5">
                <div className="text-[13px] font-semibold text-light-on-surface truncate">
                  {asset.name}
                </div>
                <div className="text-[11.5px] text-light-on-surface-variant mt-0.5">
                  {asset.meta}
                </div>
              </div>
            </div>
          );
        })}
        {filtered.length === 0 && (
          <div className="col-span-full py-12 text-center rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 text-[13.5px] text-light-on-surface-variant">
            No assets found in this filter.
          </div>
        )}
      </section>

      {/* Upload Modal */}
      {uploadOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-light-scrim/45 backdrop-blur-[2px] p-4"
          onClick={() => setUploadOpen(false)}
        >
          <form
            onSubmit={handleUpload}
            className="w-full max-w-md rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant shadow-2xl p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-headline text-[18px] text-light-on-surface">
                Add Asset to Library
              </h3>
              <button
                type="button"
                onClick={() => setUploadOpen(false)}
                className="p-1 rounded-lg hover:bg-light-surface-container"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>
            <div>
              <label className="block text-[12px] font-semibold mb-1">Filename</label>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. Launch_Broll_04.mp4"
                className="w-full px-3 py-2 rounded-lg border border-light-outline-variant text-[13px]"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[12px] font-semibold mb-1">Category</label>
                <select
                  value={newCat}
                  onChange={(e) => setNewCat(e.target.value as AssetCategory)}
                  className="w-full px-3 py-2 rounded-lg border border-light-outline-variant text-[13px]"
                >
                  <option>Videos</option>
                  <option>Images</option>
                  <option>Audio</option>
                  <option>Thumbnails</option>
                  <option>Brand Assets</option>
                </select>
              </div>
              <div>
                <label className="block text-[12px] font-semibold mb-1">Folder</label>
                <select
                  value={newFolder}
                  onChange={(e) => setNewFolder(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-light-outline-variant text-[13px]"
                >
                  {assetFolders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setUploadOpen(false)}
                className="px-4 py-2 rounded-lg border border-light-outline-variant text-[13px] font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-light-primary text-light-on-primary text-[13px] font-medium"
              >
                Save Asset
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
