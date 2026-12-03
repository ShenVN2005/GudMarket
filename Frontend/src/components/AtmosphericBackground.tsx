import React from 'react';

export const AtmosphericBackground: React.FC = () => {
  return <div className="fixed inset-0 pointer-events-none -z-10 bg-canvas" aria-hidden="true" />;
};
