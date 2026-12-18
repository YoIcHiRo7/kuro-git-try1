export const CAT_PIANO_SKILL_ID = 'cat-piano';
export const CAT_PIANO_SKILL_CODE = 'KCS-CAT-PIANO';

export const CAT_PIANO_ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' +
  '<rect x="3" y="4" width="18" height="16" rx="2.5" fill="rgba(245,206,128,0.18)"/>' +
  '<path d="M7.5 4v9.5M12 4v9.5M16.5 4v9.5"/>' +
  '<rect x="6.1" y="4" width="2.8" height="8.2" rx="0.7" fill="currentColor" stroke="none"/>' +
  '<rect x="10.6" y="4" width="2.8" height="8.2" rx="0.7" fill="currentColor" stroke="none"/>' +
  '<rect x="15.1" y="4" width="2.8" height="8.2" rx="0.7" fill="currentColor" stroke="none"/>' +
  '<path d="M9.7 13.5V20M14.3 13.5V20"/>' +
  '</svg>';

export const CAT_PIANO_DOCK_ICON_SVG =
  '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<rect x="3" y="4" width="18" height="16" rx="2.5"/>' +
  '<path d="M8 4v9M12 4v9M16 4v9"/>' +
  '<path d="M9.5 13v7M14.5 13v7"/>' +
  '</svg>';

const PIANO_TILE_TEXT: Record<string, { unsupported: string; playing: string; playingExit: string; def: string }> = {
  'zh-CN': { unsupported: '暂不支持开放角色', playing: '演奏中 · {title}', playingExit: '演奏中 · 点击退出', def: '2D / 3D 音乐厅钢琴' },
  'zh-TW': { unsupported: '暫不支援開放角色', playing: '演奏中 · {title}', playingExit: '演奏中 · 點擊退出', def: '2D / 3D 音樂廳鋼琴' },
  'en-US': { unsupported: 'Open skins unsupported', playing: 'Playing · {title}', playingExit: 'Playing · Click to exit', def: '2D / 3D Concert Piano' },
  'ja-JP': { unsupported: 'このキャラは非対応です', playing: '演奏中 · {title}', playingExit: '演奏中 · クリックで終了', def: '2D / 3D コンサートピアノ' },
  'ko-KR': { unsupported: '지원하지 않는 캐릭터입니다', playing: '연주 중 · {title}', playingExit: '연주 중 · 클릭하여 종료', def: '2D / 3D 콘서트 피아노' },
  'es-ES': { unsupported: 'Aspecto abierto no compatible', playing: 'Tocando · {title}', playingExit: 'Tocando · Clic para salir', def: 'Piano de concierto 2D / 3D' },
  'pt-BR': { unsupported: 'Skin aberta não suportada', playing: 'Tocando · {title}', playingExit: 'Tocando · Clique para sair', def: 'Piano de concerto 2D / 3D' },
  'ru-RU': { unsupported: 'Открытый скин не поддерживается', playing: 'Играет · {title}', playingExit: 'Играет · Клик для выхода', def: '2D / 3D концертный рояль' },
  'de-DE': { unsupported: 'Offener Skin nicht unterstützt', playing: 'Spielt · {title}', playingExit: 'Spielt · Klicken zum Beenden', def: '2D / 3D Konzertflügel' },
  'ar-EG': { unsupported: 'المظهر المفتوح غير مدعوم', playing: 'يعزف · {title}', playingExit: 'يعزف · انقر للخروج', def: 'بيانو حفلات 2D / 3D' },
};

export function getCatPianoTileSubText(
  locale: string,
  kind: 'unsupported' | 'playing' | 'playingExit' | 'def',
  pieceTitle?: string,
): string {
  const rec = PIANO_TILE_TEXT[locale] ?? PIANO_TILE_TEXT['en-US'];
  const raw = rec[kind];
  return pieceTitle ? raw.replace('{title}', pieceTitle) : raw;
}
