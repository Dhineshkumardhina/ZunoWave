import React from 'react';

interface EmptyStateProps {
  icon: string;
  title: string;
  description: string;
  action?: React.ReactNode;
}

export const EmptyState: React.FC<EmptyStateProps> = ({ icon, title, description, action }) => (
  <div className="flex flex-col items-center justify-center text-center py-12 px-6 rounded-2xl bg-light-surface-container-lowest border border-dashed border-light-outline-variant">
    <div className="h-12 w-12 rounded-2xl bg-light-secondary-container text-light-primary flex items-center justify-center mb-3">
      <span className="material-symbols-outlined text-[24px]">{icon}</span>
    </div>
    <h3 className="font-headline text-[17px] text-light-on-surface">{title}</h3>
    <p className="text-[13px] text-light-on-surface-variant max-w-sm mt-1 leading-relaxed">
      {description}
    </p>
    {action && <div className="mt-4">{action}</div>}
  </div>
);
