'use client';

import { Globe, Check, Settings, Zap, MousePointer2 } from 'lucide-react';
import { useKoinTranslation } from '../../hooks/useKoinTranslation';
import ModalShell from './ModalShell';

interface SettingsModalProps {
    isOpen: boolean;
    onClose: () => void;
    currentLanguage: string;
    onLanguageChange: (lang: 'en' | 'es' | 'fr') => void;
    systemColor?: string;
    hapticsEnabled: boolean;
    onToggleHaptics: () => void;
    /** DOS: mouse sensitivity (1 = 100%); the slider shows when onMouseSpeedChange is given */
    mouseSpeed?: number;
    onMouseSpeedChange?: (speed: number) => void;
}

export default function SettingsModal({
    isOpen,
    onClose,
    currentLanguage,
    onLanguageChange,
    systemColor = '#00FF41',
    hapticsEnabled,
    onToggleHaptics,
    mouseSpeed = 1,
    onMouseSpeedChange,
}: SettingsModalProps) {
    const t = useKoinTranslation();

    const languages = [
        { code: 'en', name: 'English' },
        { code: 'es', name: 'Español' },
        { code: 'fr', name: 'Français' },
    ] as const;

    return (
        <ModalShell
            isOpen={isOpen}
            onClose={onClose}
            title={t.settings.title}
            icon={<Settings size={20} className="text-white" />}
            maxWidth="sm"
            footer={
                <button
                    onClick={onClose}
                    className="text-sm text-gray-500 hover:text-white transition-colors w-full text-center"
                >
                    {t.modals.shortcuts.pressEsc}
                </button>
            }
        >
            {/* Content */}
            <div className="p-6 space-y-6">
                {/* Language Section */}
                <div className="space-y-3">
                    <div className="flex items-center gap-2 text-sm font-medium text-gray-400">
                        <Globe size={16} />
                        <span>{t.settings.language}</span>
                    </div>

                    <div className="grid gap-2">
                        {languages.map((lang) => {
                            const isActive = currentLanguage === lang.code;
                            return (
                                <button
                                    key={lang.code}
                                    onClick={() => onLanguageChange(lang.code)}
                                    className={`
                                        flex items-center justify-between px-4 py-3 rounded-lg border transition-all
                                        ${isActive
                                            ? 'bg-white/10 border-white/20 text-white'
                                            : 'bg-black/20 border-transparent text-gray-400 hover:bg-white/5 hover:text-white'
                                        }
                                    `}
                                >
                                    <span>{lang.name}</span>
                                    {isActive && (
                                        <Check size={16} style={{ color: systemColor }} />
                                    )}
                                </button>
                            );
                        })}
                    </div>
                </div>
                {/* Mouse sensitivity (DOS) */}
                {onMouseSpeedChange && (
                    <div className="space-y-3">
                        <label htmlFor="koin-mouse-speed" className="flex items-center gap-2 text-sm font-medium text-gray-400">
                            <MousePointer2 size={16} />
                            <span>{t.settings.mouseSpeed}</span>
                            <span className="ml-auto font-mono text-white">{Math.round(mouseSpeed * 100)}%</span>
                        </label>
                        <input
                            id="koin-mouse-speed"
                            type="range"
                            min={0.2}
                            max={3}
                            step={0.1}
                            value={mouseSpeed}
                            onChange={(e) => onMouseSpeedChange(Number(e.target.value))}
                            className="w-full cursor-pointer"
                            style={{ accentColor: systemColor }}
                        />
                    </div>
                )}
                {/* Haptics Section */}
                <div className="space-y-3">
                    <div className="flex items-center gap-2 text-sm font-medium text-gray-400">
                        <Zap size={16} />
                        <span>{t.settings.haptics}</span>
                    </div>

                    <button
                        onClick={onToggleHaptics}
                        className={`
                            w-full flex items-center justify-between px-4 py-3 rounded-lg border transition-all
                            ${hapticsEnabled
                                ? 'bg-white/10 border-white/20 text-white'
                                : 'bg-black/20 border-transparent text-gray-400 hover:bg-white/5 hover:text-white'
                            }
                        `}
                    >
                        <span>{t.settings.enableHaptics}</span>
                        <div className={`w-10 h-6 rounded-full p-1 transition-colors ${hapticsEnabled ? 'bg-[#00FF41]' : 'bg-gray-700'}`}>
                            <div
                                className={`w-4 h-4 rounded-full bg-white transition-transform ${hapticsEnabled ? 'translate-x-4' : 'translate-x-0'}`}
                            />
                        </div>
                    </button>
                </div>
            </div>
        </ModalShell>
    );
}

