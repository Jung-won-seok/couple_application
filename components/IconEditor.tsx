import {
  useRef,
  useState,
  useEffect,
  useLayoutEffect,
  type PointerEvent,
} from "react";
import {
  gesture,
  initial,
  transform,
  themePath,
  type Edit,
  type Point,
} from "../lib/appIcons";
import { drawPhoto, png } from "../lib/iconPhoto";
import { useLocale } from "./Language";
import css from "./AppIcons.module.css";

export function IconEditor({
  previous,
  source,
  cancel,
  save,
  busy,
}: {
  previous: string;
  source: HTMLCanvasElement;
  cancel: () => void;
  save: (photo: Blob) => Promise<void>;
  busy: boolean;
}) {
  const { t } = useLocale();
  const [edit, set] = useState(initial);
  const [badge, setBadge] = useState<HTMLImageElement>();
  const [failed, setFailed] = useState(false);
  const [rendering, render] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const dark = useRef<HTMLCanvasElement>(null);
  const small = useRef<HTMLCanvasElement>(null);
  const pointers = useRef(new Map<number, Point>());
  const locked = busy || rendering;
  const waiting = edit.sticker !== "none" && !badge;
  const w = source.width,
    h = source.height;
  useEffect(() => {
    if (edit.sticker === "none") return;
    let alive = true;
    const img = new Image();
    img.src =
      themePath(edit.sticker === "heart" ? "pink" : edit.sticker) + "/512.png";
    img.decode().then(
      () => {
        if (alive) setBadge(img);
      },
      () => {
        if (alive) setFailed(true);
      },
    );
    return () => {
      alive = false;
    };
  }, [edit.sticker]);
  useLayoutEffect(() => {
    drawPhoto(canvas.current!, source, edit, badge);
    for (const preview of [small.current, dark.current]) {
      preview!.getContext("2d")!.drawImage(canvas.current!, 0, 0, 180, 180);
    }
  }, [edit, source, badge]);
  const point = (e: PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: (e.clientX - r.left) / r.width - 0.5,
      y: (e.clientY - r.top) / r.height - 0.5,
    };
  };
  const begin = (e: PointerEvent<HTMLCanvasElement>) => {
    if (locked || pointers.current.size >= 2) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, point(e));
  };
  const end = (e: PointerEvent<HTMLCanvasElement>) => {
    pointers.current.delete(e.pointerId);
  };
  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    const map = pointers.current;
    if (!map.has(e.pointerId) || locked) return;
    const before = gesture([...map.values()]);
    map.set(e.pointerId, point(e));
    const after = gesture([...map.values()]);
    const ratio =
      before.distance > 0.002 ? after.distance / before.distance : 1;
    set((v) => transform(v, w, h, before, after, ratio));
  };
  const center = { x: 0, y: 0 };
  function update(patch: Partial<Edit>) {
    set((v) => ({ ...v, ...patch }));
  }
  async function finish() {
    render(true);
    setFailed(false);
    try {
      await save(await png(canvas.current!));
    } catch {
      setFailed(true);
    } finally {
      render(false);
    }
  }
  return (
    <div className={css.stack}>
      <div className={css.stage}>
        <canvas
          ref={canvas}
          width="1024"
          height="1024"
          className={css.crop}
          aria-label={t("정사각형 사진 편집", "Обрезка фото")}
          onPointerDown={begin}
          onPointerMove={move}
          onPointerUp={end}
          onPointerCancel={end}
          onLostPointerCapture={end}
        />
      </div>
      <div className={css.compare}>
        <div className={css.phone}>
          <img width="56" height="56" src={previous} alt="" />
          <span>{t("이전 선택", "Было")}</span>
        </div>
        <div className={css.phone}>
          <canvas
            width="180"
            height="180"
            ref={small}
            aria-label={t("밝은 배경 미리보기", "Светлый фон")}
          />
          <span>사잇날</span>
        </div>
        <div className={css.phone}>
          <canvas
            width="180"
            height="180"
            ref={dark}
            aria-label={t("어두운 배경 미리보기", "Тёмный фон")}
          />
          <span>사잇날</span>
        </div>
      </div>
      <small>
        {t(
          "드래그로 이동하고 두 손가락으로 크기를 조절해요. 축소하면 사진 전체가 보여요.",
          "Перемещай фото и меняй масштаб двумя пальцами. Уменьши, чтобы увидеть фото целиком.",
        )}
      </small>
      <label className={css.range}>
        {t("확대", "Масштаб")}
        <input
          type="range"
          min={Math.min(w, h) / Math.max(w, h)}
          max="6"
          step="any"
          value={edit.zoom}
          onChange={(e) => {
            const value = e.target.valueAsNumber;
            set((v) => transform(v, w, h, center, center, value / v.zoom));
          }}
        />
        <output>{Math.round(edit.zoom * 100)}%</output>
      </label>
      <div className={css.row}>
        <button
          className="secondary"
          onClick={() =>
            update({ turn: (edit.turn + 1) % 4, x: -edit.y, y: edit.x })
          }
        >
          {t("90° 회전", "Поворот 90°")}
        </button>
        <button
          className="secondary"
          onClick={() => {
            set(initial);
            setBadge(undefined);
            setFailed(false);
          }}
        >
          {t("초기화", "Сбросить")}
        </button>
      </div>
      <div className={css.row}>
        <label className={css.color}>
          {t("배경", "Фон")}
          <input
            type="color"
            value={edit.bg}
            onChange={(e) => update({ bg: e.target.value })}
          />
        </label>
        <label className={css.color}>
          {t("테두리", "Рамка")}
          <input
            type="color"
            value={edit.border}
            onChange={(e) =>
              update({ border: e.target.value, width: edit.width || 3 })
            }
          />
        </label>
      </div>
      <label className={css.range}>
        {t("두께", "Толщина")}
        <input
          type="range"
          min="0"
          max="12"
          value={edit.width}
          onChange={(e) => update({ width: e.target.valueAsNumber })}
        />
        <output>{edit.width}%</output>
      </label>
      <div
        className={css.badges}
        role="group"
        aria-label={t("장식", "Украшение")}
      >
        {(["none", "heart", "puppy", "bunny"] as const).map((id, i) => (
          <button
            key={id}
            aria-pressed={edit.sticker === id}
            onClick={() => {
              if (id !== edit.sticker) {
                setFailed(false);
                setBadge(undefined);
                update({ sticker: id });
              }
            }}
          >
            {
              [
                t("없음", "Без"),
                t("하트", "Сердце"),
                t("강아지", "Щенок"),
                t("토끼", "Зайка"),
              ][i]
            }
          </button>
        ))}
      </div>
      {failed && (
        <small role="alert">
          {t(
            "그림을 만들지 못했어요. 장식 없이 다시 시도해 주세요.",
            "Не удалось создать значок. Попробуй без украшения.",
          )}
        </small>
      )}
      <div className={css.actions}>
        <button className="secondary" disabled={locked} onClick={cancel}>
          {t("취소", "Отмена")}
        </button>
        <button
          className="primary"
          disabled={locked || waiting}
          onClick={finish}
        >
          {t("저장 후 적용 방법 보기", "Сохранить и продолжить")}
        </button>
      </div>
    </div>
  );
}
