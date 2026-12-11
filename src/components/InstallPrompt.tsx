import { useEffect, useRef, useState } from 'react';

type InstallChoice = 'accepted' | 'dismissed';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: InstallChoice; platform: string }>;
  prompt: () => Promise<void>;
}

const DISMISSED_KEY = 'qamar-install-prompt-dismissed';

function isStandalone(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

function isIosSafari(): boolean {
  const userAgent = window.navigator.userAgent;
  const isIos = /iPad|iPhone|iPod/.test(userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isSafari = /Safari/i.test(userAgent) && !/(CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo)/i.test(userAgent);
  return isIos && isSafari;
}

function wasDismissed(): boolean {
  try {
    return window.localStorage.getItem(DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

function rememberDismissal(): void {
  try {
    window.localStorage.setItem(DISMISSED_KEY, '1');
  } catch {
    // The banner remains dismissible for this visit when storage is unavailable.
  }
}

/**
 * Optional PWA install banner. Mount it from the app shell; it does not register a
 * service worker or modify application navigation.
 */
export default function InstallPrompt() {
  const [visible, setVisible] = useState(false);
  const [iosHelp, setIosHelp] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const promptRef = useRef<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    if (isStandalone() || wasDismissed()) return;

    const onBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      const deferred = event as BeforeInstallPromptEvent;
      promptRef.current = deferred;
      setInstallPrompt(deferred);
      setIosHelp(false);
      setVisible(true);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);

    if (isIosSafari()) {
      setIosHelp(true);
      setVisible(true);
    }

    return () => window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
  }, []);

  const close = () => {
    rememberDismissal();
    setVisible(false);
  };

  const install = async () => {
    const deferred = promptRef.current;
    if (!deferred) return;

    try {
      await deferred.prompt();
      const choice = await deferred.userChoice;
      if (choice.outcome === 'accepted') setVisible(false);
    } catch {
      // Keep the prompt available if the browser's install UI cannot be opened.
    } finally {
      promptRef.current = null;
      setInstallPrompt(null);
    }
  };

  if (!visible || isStandalone()) return null;

  return (
    <aside
      role="dialog"
      aria-label="إضافة قمر إلى الشاشة الرئيسية"
      dir="rtl"
      style={{
        position: 'fixed',
        zIndex: 1000,
        right: 'max(16px, env(safe-area-inset-right))',
        left: 'max(16px, env(safe-area-inset-left))',
        bottom: 'max(16px, env(safe-area-inset-bottom))',
        display: 'flex',
        alignItems: 'center',
        gap: 14,
        maxWidth: 620,
        marginInline: 'auto',
        padding: '16px 18px',
        color: '#fff9e9',
        background: 'linear-gradient(135deg, #1e2c54, #14203f)',
        border: '1px solid #f1c76f55',
        borderRadius: 18,
        boxShadow: '0 16px 44px #101b3b40',
        fontFamily: "'Cairo', system-ui, sans-serif",
      }}
    >
      <img
        src="/icons/qamar-mark.svg"
        alt=""
        width="44"
        height="44"
        style={{ flex: '0 0 auto', borderRadius: 13 }}
      />
      <div style={{ flex: 1, minWidth: 0 }}>
        <strong style={{ display: 'block', color: '#f1d68f', fontSize: 14, lineHeight: 1.6 }}>
          اجعل قمر أقرب إليك
        </strong>
        {iosHelp ? (
          <p style={{ margin: 0, color: '#eee9d9', fontSize: 12, lineHeight: 1.8 }}>
            لإضافته إلى الشاشة الرئيسية: اضغط زر المشاركة في Safari، ثم اختر «إضافة إلى الشاشة الرئيسية».
          </p>
        ) : (
          <p style={{ margin: 0, color: '#eee9d9', fontSize: 12, lineHeight: 1.8 }}>
            ثبّت قمر على جهازك لفتحه بسهولة من الشاشة الرئيسية.
          </p>
        )}
      </div>
      {installPrompt && !iosHelp && (
        <button
          type="button"
          onClick={install}
          style={{
            flex: '0 0 auto',
            minHeight: 42,
            padding: '9px 15px',
            color: '#1e2c54',
            background: '#f1c76f',
            border: 0,
            borderRadius: 12,
            font: 'inherit',
            fontSize: 12,
            fontWeight: 800,
            whiteSpace: 'nowrap',
          }}
        >
          تثبيت
        </button>
      )}
      <button
        type="button"
        onClick={close}
        aria-label="إغلاق رسالة التثبيت"
        style={{
          flex: '0 0 auto',
          display: 'grid',
          placeItems: 'center',
          width: 36,
          height: 36,
          padding: 0,
          color: '#fff9e9',
          background: '#ffffff12',
          border: '1px solid #ffffff2b',
          borderRadius: 10,
          font: 'inherit',
          fontSize: 20,
          lineHeight: 1,
        }}
      >
        <span aria-hidden="true">×</span>
      </button>
    </aside>
  );
}
