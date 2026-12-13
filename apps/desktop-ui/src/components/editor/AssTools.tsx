import { Crosshair, Music2, Scaling, Shapes, Trash2 } from 'lucide-react';
import {
  drawingToSvgPath,
  equalizeKaraoke,
  karaokeTotalMs,
  makeKaraoke,
  parseAssDrawing,
  parseKaraoke,
  readAssPosition,
  removeAssPosition,
  scaleAssDrawing,
  writeAssPosition,
  writeKaraokeDurations,
  type SubtitleEvent,
} from '@subtitle-agent/core-domain';
import { useProjectStore } from '../../stores/projectStore.js';

function commit(event: SubtitleEvent, rawText: string, key: string) {
  useProjectStore.getState().updateEvent(event.id, { rawText }, `${key}:${event.id}`);
}

export function AssTools({ event, format }: { event: SubtitleEvent; format: 'srt' | 'ass' }) {
  if (format !== 'ass') return null;
  const document = useProjectStore((state) => state.document);
  const position = readAssPosition(event.rawText);
  const syllables = parseKaraoke(event.rawText);
  const drawing = parseAssDrawing(event.rawText);
  const playResX = document.scriptInfo.playResX || 1920;
  const playResY = document.scriptInfo.playResY || 1080;

  return (
    <div className="ass-tools">
      <div className="ass-tools__bar">
        <span className="ass-tools__title">
          <Crosshair /> Position
        </span>
        {position ? (
          <>
            <span className="mono ass-tools__value">
              {Math.round(position.x)}, {Math.round(position.y)}
            </span>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => commit(event, writeAssPosition(event.rawText, { x: 0, y: 0 }), 'pos')}
            >
              Lock to top-left
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => commit(event, removeAssPosition(event.rawText), 'pos-remove')}
            >
              <Trash2 /> Remove
            </button>
          </>
        ) : (
          <>
            <span className="faint" style={{ fontSize: '0.5938rem' }}>
              Flowing text
            </span>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() =>
                commit(
                  event,
                  writeAssPosition(event.rawText, {
                    x: Math.round(playResX / 2),
                    y: Math.round(playResY / 2),
                  }),
                  'pos-add',
                )
              }
            >
              <Crosshair /> Place at center
            </button>
          </>
        )}
        <span className="faint" style={{ marginLeft: 'auto', fontSize: '0.5625rem' }}>
          Drag the yellow handle on the video.
        </span>
      </div>

      {event.category === 'karaoke' || syllables.length > 0 ? (
        <div className="ass-tools__section">
          <div className="ass-tools__bar">
            <span className="ass-tools__title">
              <Music2 /> Karaoke
            </span>
            <span className="mono ass-tools__value">
              {syllables.length} syllables · {(karaokeTotalMs(event.rawText) / 1000).toFixed(2)}s
            </span>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() =>
                commit(
                  event,
                  event.category === 'karaoke' && syllables.length === 0
                    ? makeKaraoke(event.rawText, event.endMs - event.startMs)
                    : equalizeKaraoke(event.rawText, event.endMs - event.startMs),
                  'karaoke-even',
                )
              }
            >
              {syllables.length === 0 ? 'Build syllables' : 'Even timing'}
            </button>
          </div>
          {syllables.length > 0 ? (
            <div className="karaoke-grid">
              {syllables.map((syllable, index) => (
                <label className="karaoke-cell" key={`${syllable.startMs}-${index}`}>
                  <span className="karaoke-cell__text">{syllable.text.trim() || '␠'}</span>
                  <input
                    className="input input--mono"
                    type="number"
                    min={0}
                    max={60_000}
                    step={1}
                    value={syllable.durationCs}
                    onChange={(change) => {
                      const durations = syllables.map((item) => item.durationCs);
                      durations[index] = Math.max(0, Number(change.target.value) || 0);
                      commit(event, writeKaraokeDurations(event.rawText, durations), `karaoke-${index}`);
                    }}
                  />
                  <span className="karaoke-cell__unit">cs</span>
                </label>
              ))}
            </div>
          ) : (
            <div className="faint" style={{ fontSize: '0.5938rem' }}>
              Build a syllable track from the visible text, then nudge each card. libass renders
              the same tags in the preview.
            </div>
          )}
        </div>
      ) : null}

      {drawing ? (
        <div className="ass-tools__section">
          <div className="ass-tools__bar">
            <span className="ass-tools__title">
              <Shapes /> Vector drawing
            </span>
            <span className="mono ass-tools__value">
              {drawing.points} pts · {drawing.bounds.width}×{drawing.bounds.height}
            </span>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => commit(event, scaleAssDrawing(event.rawText, 0.9), 'draw-scale')}
            >
              <Scaling /> 90%
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => commit(event, scaleAssDrawing(event.rawText, 1.1), 'draw-scale')}
            >
              110%
            </button>
          </div>
          <svg
            className="drawing-preview"
            viewBox={`0 0 ${playResX} ${playResY}`}
            role="img"
            aria-label="Vector drawing preview"
          >
            <path d={drawingToSvgPath(drawing)} fill="rgba(250,204,21,.2)" stroke="var(--cue)" strokeWidth={3} />
          </svg>
          <div className="faint" style={{ fontSize: '0.5938rem' }}>
            Edit the path in Text / override tags. The preview uses PlayRes coordinates; scaling
            rewrites only the drawing payload.
          </div>
        </div>
      ) : null}
    </div>
  );
}