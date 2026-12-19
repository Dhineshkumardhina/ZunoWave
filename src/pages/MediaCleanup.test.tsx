import React from 'react';
import { fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppProvider } from '../context/AppContext';
import { AudioStudioPage } from './AudioStudioPage';
import { VideoStudioPage } from './VideoStudioPage';

describe('Media Studio object URL cleanup', () => {
  let urlCounter = 0;
  let createObjectURLSpy: ReturnType<typeof vi.spyOn>;
  let revokeObjectURLSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    urlCounter = 0;
    window.localStorage.clear();
    createObjectURLSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockImplementation(() => `blob:zunowave-test-${++urlCounter}`);
    revokeObjectURLSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('revokes VideoStudioPage object URLs on replacement and unmount', () => {
    const { container, unmount } = render(
      <AppProvider>
        <VideoStudioPage />
      </AppProvider>
    );

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).not.toBeNull();

    const firstFile = new File(['video-bytes'], 'demo.mp4', { type: 'video/mp4' });
    fireEvent.change(input, { target: { files: [firstFile] } });
    expect(createObjectURLSpy).toHaveBeenCalledTimes(1);

    // Replacing a clip with the same filename revokes the old object URL immediately
    const replacementFile = new File(['video-bytes-v2'], 'demo.mp4', { type: 'video/mp4' });
    fireEvent.change(input, { target: { files: [replacementFile] } });
    expect(createObjectURLSpy).toHaveBeenCalledTimes(2);
    expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:zunowave-test-1');

    // Unmounting revokes the remaining object URL
    unmount();
    expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:zunowave-test-2');
  });

  it('revokes AudioStudioPage object URLs on replacement and unmount', () => {
    const { container, unmount } = render(
      <AppProvider>
        <AudioStudioPage />
      </AppProvider>
    );

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).not.toBeNull();

    const firstFile = new File(['audio-bytes'], 'voiceover.wav', { type: 'audio/wav' });
    fireEvent.change(input, { target: { files: [firstFile] } });
    expect(createObjectURLSpy).toHaveBeenCalledTimes(1);

    const replacementFile = new File(['audio-bytes-v2'], 'voiceover.wav', { type: 'audio/wav' });
    fireEvent.change(input, { target: { files: [replacementFile] } });
    expect(createObjectURLSpy).toHaveBeenCalledTimes(2);
    expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:zunowave-test-1');

    unmount();
    expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:zunowave-test-2');
  });
});
