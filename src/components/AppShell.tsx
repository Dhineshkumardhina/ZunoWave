import React, { useState } from 'react';
import { useApp } from '../context/AppContext';
import { Sidebar } from './Sidebar';
import { TopNav } from './TopNav';
import { Button, Modal } from './ui';

export const AppShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { route, pushToast } = useApp();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  return (
    <div className="min-h-screen flex bg-light-surface-container-low text-light-on-surface">
      {/* Desktop persistent sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        <Sidebar />
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-light-scrim/40 backdrop-blur-[1px]"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] h-full shadow-2xl">
            <Sidebar
              onNavigate={() => setMobileMenuOpen(false)}
              onCloseMobile={() => setMobileMenuOpen(false)}
            />
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <TopNav
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onOpenHelp={() => setHelpOpen(true)}
        />

        <main
          className={`flex-1 w-full mx-auto px-4 lg:px-6 py-6 ${
            route === 'video' ? 'max-w-[1600px]' : 'max-w-[1440px]'
          }`}
        >
          {children}
        </main>
      </div>

      {/* Help Modal */}
      <Modal
        open={helpOpen}
        onClose={() => setHelpOpen(false)}
        title="Studio Shortcuts & Help"
        subtitle="ZunoWave — Create Beyond Limits."
        size="md"
      >
        <div className="space-y-3 text-[13px] text-light-on-surface-variant">
          <div className="flex items-center justify-between py-2 border-b border-light-surface-variant">
            <span>Quick jump across all modules</span>
            <kbd className="font-mono text-[11px] px-2 py-0.5 rounded bg-light-surface-container border border-light-outline-variant text-light-on-surface">
              ⌘K / Ctrl+K
            </kbd>
          </div>
          <div className="flex items-center justify-between py-2 border-b border-light-surface-variant">
            <span>Close active dialog or palette</span>
            <kbd className="font-mono text-[11px] px-2 py-0.5 rounded bg-light-surface-container border border-light-outline-variant text-light-on-surface">
              Esc
            </kbd>
          </div>
          <p className="pt-1 leading-relaxed">
            This frontend foundation runs clean History API routing across all 16 screens. AI
            Research and AI Script Studio call the server-side Gemini endpoint when configured;
            external social publishing remains local draft planning until OAuth is connected.
          </p>
        </div>
        <div className="mt-5 flex justify-end">
          <Button
            onClick={() => {
              setHelpOpen(false);
              pushToast('Studio shortcuts ready (press ⌘K anytime)', 'info');
            }}
          >
            Got it
          </Button>
        </div>
      </Modal>
    </div>
  );
};
