'use client';

import { useState } from 'react';
import GamePage from '@/components/game/GamePage';
import HowToPlayDialog from '@/components/game/HowToPlayDialog';
import ModesHome from '@/components/game/ModesHome';
import SettingsDialog from '@/components/game/SettingsDialog';
import { useBackgroundMusic } from '@/hooks/useBackgroundMusic';
import { getPortalUrl } from '@/lib/apiBase';
import { loadGameSettings, MAX_MOVE_VOLUME, saveGameSettings } from '@/lib/game/settings';
import { usePortalSession } from '@/hooks/usePortalSession';
import { getPortalLoginUrl, type PortalLocale } from '@/lib/portal-session';

function GuestHome({ portalLocale }: { portalLocale?: PortalLocale }) {
  const [settings, setSettings] = useState(loadGameSettings);
  const [dialog, setDialog] = useState<'settings' | 'rules' | null>(null);
  useBackgroundMusic('home', settings.music, settings.volume / MAX_MOVE_VOLUME);

  const login = () => window.location.assign(getPortalLoginUrl(portalLocale));
  return (
    <>
      <ModesHome
        portalUrl={getPortalUrl('braingames', portalLocale)}
        onLogin={login}
        onPlay={login}
        onLeaderboard={login}
        onSettings={() => setDialog('settings')}
      />
      {dialog === 'settings' && <SettingsDialog
        settings={settings}
        onSave={next => {
          setSettings(next);
          saveGameSettings(next);
        }}
        onClose={() => setDialog(null)}
        onRules={() => setDialog('rules')}
      />}
      {dialog === 'rules' && <HowToPlayDialog onClose={() => setDialog(null)} />}
    </>
  );
}

export default function Home() {
  const { user, context, loading } = usePortalSession();

  if (loading) {
    return (
      <div className="flex items-center justify-center h-screen bg-slate-900 text-white">
        <div className="text-center">
          <div className="animate-spin rounded-full h-16 w-16 border-t-2 border-b-2 border-cyan-500 mx-auto mb-4" />
          <p>Loading Knightours Chess...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <GuestHome portalLocale={context?.portalLocale} />;
  }

  return (
    <GamePage
      key={user.user_id}
      accountId={user.user_id}
      username={user.username}
      locale={context?.locale}
      portalLocale={context?.portalLocale}
      initialPortalAssets={context?.assets ?? null}
    />
  );
}
