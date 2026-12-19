import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from './ErrorBoundary';

const Bomb: React.FC<{ shouldThrow: boolean }> = ({ shouldThrow }) => {
  if (shouldThrow) {
    throw new Error('Simulated render failure');
  }
  return <div>Healthy Workspace View</div>;
};

describe('ErrorBoundary', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders children when no error occurs', () => {
    render(
      <ErrorBoundary>
        <Bomb shouldThrow={false} />
      </ErrorBoundary>
    );
    expect(screen.getByText('Healthy Workspace View')).toBeInTheDocument();
  });

  it('catches rendering errors, displays fallback UI, and supports retry & navigation', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const onNavigateHome = vi.fn();
    let shouldThrow = true;
    const DynamicBomb: React.FC = () => {
      if (shouldThrow) {
        throw new Error('Simulated render failure');
      }
      return <div>Healthy Workspace View</div>;
    };

    const { rerender } = render(
      <ErrorBoundary scopeLabel="Video Studio" onNavigateHome={onNavigateHome}>
        <DynamicBomb />
      </ErrorBoundary>
    );
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByText(/Something went wrong in Video Studio/i)).toBeInTheDocument();

    shouldThrow = false;
    fireEvent.click(screen.getByRole('button', { name: /Try Again/i }));
    expect(screen.getByText('Healthy Workspace View')).toBeInTheDocument();

    shouldThrow = true;
    rerender(
      <ErrorBoundary scopeLabel="Video Studio" onNavigateHome={onNavigateHome}>
        <DynamicBomb key="second-failure" />
      </ErrorBoundary>
    );
    fireEvent.click(screen.getByRole('button', { name: /Return to Dashboard/i }));
    expect(onNavigateHome).toHaveBeenCalledTimes(1);
  });
});
