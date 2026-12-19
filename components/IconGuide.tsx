import { useEffect, useState } from "react";
import { installPath, sizes, type Size } from "../lib/appIcons";
import { exportIcon, type Choice } from "../lib/iconPhoto";
import { useLocale } from "./Language";
import { Icon } from "./ui";
import css from "./AppIcons.module.css";

function Export({ choice }: { choice: Choice }) {
  const { t } = useLocale();
  const [size, setSize] = useState<Size>(1024);
  const [prepared, setFile] = useState<{ url: string; file: File }>();
  const [error, fail] = useState(false);
  const [notice, message] = useState("");
  useEffect(() => {
    const ctl = new AbortController();
    let url = "";
    setFile(undefined);
    fail(false);
    message("");
    exportIcon(choice, size, ctl.signal)
      .then((blob) => {
        if (ctl.signal.aborted) return;
        const file = new File([blob], "saitnal-" + size + ".png", {
          type: "image/png",
        });
        url = URL.createObjectURL(file);
        setFile({ file, url });
      })
      .catch(() => {
        if (!ctl.signal.aborted) fail(true);
      });
    return () => {
      ctl.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [choice, size]);
  async function share() {
    if (!prepared) return;
    try {
      await navigator.share({ files: [prepared.file] });
      message(
        t(
          "사진 앱에서 이미지를 확인해 주세요.",
          "Проверь изображение в приложении «Фото».",
        ),
      );
    } catch (e) {
      if ((e as Error).name !== "AbortError")
        message(
          t(
            "공유를 열지 못했어요. PNG를 다운로드해 주세요.",
            "Не удалось поделиться. Скачай PNG.",
          ),
        );
    }
  }
  const canShare =
    prepared &&
    typeof navigator.share === "function" &&
    navigator.canShare?.({ files: [prepared.file] });
  return (
    <div className={css.stack}>
      <label className={css.format}>
        {t("이미지 크기", "Размер PNG")}
        <select
          value={size}
          onChange={(e) => {
            setFile(undefined);
            setSize(sizes.find((s) => String(s) === e.target.value)!);
          }}
        >
          {sizes.map((s) => (
            <option value={s} key={s}>
              {s === "maskable"
                ? "512 × 512 · Maskable"
                : s +
                  " × " +
                  s +
                  (s === 180 ? " · Apple" : s === 1024 ? "" : " · PWA")}
            </option>
          ))}
        </select>
      </label>
      {!prepared && !error && (
        <small role="status">{t("PNG 준비 중…", "Подготовка PNG…")}</small>
      )}
      {prepared && (
        <div className={css.row}>
          {canShare && (
            <button className="primary" onClick={share}>
              {t("저장·공유", "Поделиться")}
            </button>
          )}
          <a
            className={canShare ? "secondary" : "primary"}
            download={prepared.file.name}
            href={prepared.url}
          >
            {t("PNG 다운로드", "Скачать PNG")}
          </a>
        </div>
      )}
      {error && (
        <small role="alert">
          {t(
            "내보내기에 실패했어요. 다시 열어 주세요.",
            "Не удалось подготовить файл. Открой экран ещё раз.",
          )}
        </small>
      )}
      {notice && <small role="status">{notice}</small>}
    </div>
  );
}
function Address({ url }: { url: string }) {
  const { t } = useLocale();
  const [status, update] = useState<"copied" | "manual">();
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      update("copied");
    } catch {
      update("manual");
    }
  }
  return (
    <>
      <button className="secondary" onClick={copy}>
        {status === "copied"
          ? t("주소를 복사했어요", "Адрес скопирован")
          : t("주소 복사", "Скопировать адрес")}
      </button>
      {status === "manual" && (
        <label className={css.stack}>
          {t(
            "길게 눌러 복사해 주세요.",
            "Нажми и удерживай, чтобы скопировать.",
          )}
          <input
            readOnly
            onFocus={(e) => e.currentTarget.select()}
            value={url}
          />
        </label>
      )}
    </>
  );
}

export function IconGuide({
  choice,
  src,
  back,
}: {
  choice: Choice;
  src: string;
  back: () => void;
}) {
  const { t, lang } = useLocale();
  const builtin = "theme" in choice;
  const [shortcut, setShortcut] = useState(!builtin);
  const trial = !builtin && !shortcut;
  const url =
    location.origin +
    (shortcut
      ? "/"
      : builtin
        ? installPath(choice.theme, lang)
        : "/photo-icon.html?lang=" + lang);
  const list = shortcut
    ? [
        t(
          "‘저장·공유’에서 ‘이미지 저장’을 누르거나 ‘PNG 다운로드’로 파일에 저장해요.",
          "Выбери «Поделиться» → «Сохранить изображение» или скачай PNG в «Файлы».",
        ),
        t(
          "‘주소 복사’를 눌러요. 단축어 앱에서 + 를 누르고 ‘URL’ 동작에 주소를 붙여 넣은 뒤 ‘URL 열기’를 추가해요.",
          "Нажми «Скопировать адрес». В «Командах» нажми +, добавь действие «URL», вставь адрес и добавь «Открыть URL».",
        ),
        t(
          "단축어 세부사항 → 홈 화면에 추가 → 아이콘 → 사진 선택 또는 파일 선택에서 저장한 PNG를 골라요. 이름을 사잇날로 입력하고 추가해요.",
          "В сведениях команды выбери «На экран Домой». Нажми на значок, выбери фото или файл PNG, укажи имя 사잇날 и добавь.",
        ),
      ]
    : trial
      ? [
          t(
            "PNG 다운로드를 눌러 파일 앱에 저장해요. 180 × 180 또는 1024 × 1024를 추천해요.",
            "Скачай PNG в «Файлы». Подойдёт 180 × 180 или 1024 × 1024.",
          ),
          t(
            "아래 설치 페이지를 Safari에서 열고 ‘PNG 선택’으로 방금 받은 파일을 골라요. 앱 안이라면 주소를 복사해 Safari에 붙여 넣으세요.",
            "Открой страницу установки в Safari и выбери скачанный PNG. В веб-приложении скопируй адрес и вставь в Safari.",
          ),
          t(
            "공유 → 홈 화면에 추가에서 내 사진이 보일 때만 ‘웹 앱으로 열기’가 있으면 켜고 추가해요. 다른 그림이 보이면 취소하고 단축어를 이용하세요.",
            "Нажми «Поделиться» → «На экран Домой». Если видно твоё фото, включи режим веб-приложения, если доступен, и добавь. Иначе отмени и используй «Команды».",
          ),
        ]
      : [
          t(
            "이 테마의 설치 페이지를 Safari에서 열어요. 앱 안이라면 주소를 복사해서 Safari에 붙여 넣으세요.",
            "Открой страницу темы в Safari. Если ты в приложении, скопируй адрес и вставь его в Safari.",
          ),
          t(
            "공유 메뉴에서 ‘홈 화면에 추가’를 눌러요.",
            "В меню «Поделиться» выбери «На экран Домой».",
          ),
          t(
            "선택한 그림이 보이는지 확인하고 ‘웹 앱으로 열기’를 켠 뒤 ‘추가’를 눌러요.",
            "Проверь значок, включи «Открывать как веб-приложение» и нажми «Добавить».",
          ),
        ];
  return (
    <div className={css.stack}>
      <div className={css.hero}>
        <img src={src} alt="" width="72" height="72" />
        <div>
          <strong>
            {shortcut
              ? t("사진으로 단축어 만들기", "Команда с фото")
              : trial
                ? t("Safari에서 사진으로 추가", "С фото через Safari")
                : t("Safari에서 다시 추가", "Добавить из Safari")}
          </strong>
          <small>
            {shortcut
              ? t(
                  "기존 앱은 그대로 두고 사진 바로가기를 추가해요. 브라우저에서 열리면 다시 로그인해야 할 수 있어요.",
                  "Значок приложения останется прежним. При открытии в браузере может понадобиться вход.",
                )
              : trial
                ? t(
                    "실험 기능이에요. 사진은 전송되지 않아요. iOS에서 기본 아이콘이 보이거나 다시 로그인해야 할 수 있어요.",
                    "Тестовый режим. Фото не отправляется на сервер. iOS может показать стандартный значок или запросить вход.",
                  )
                : t(
                    "기존 아이콘은 자동으로 바뀌지 않아요. 다시 로그인해야 할 수 있어요.",
                    "Старый значок не изменится сам. Может потребоваться новый вход.",
                  )}
          </small>
        </div>
      </div>
      {!builtin && (
        <div
          className={css.badges}
          role="group"
          aria-label={t("추가 방법", "Способ добавления")}
        >
          <button aria-pressed={shortcut} onClick={() => setShortcut(true)}>
            {t("단축어 · 추천", "Команды")}
          </button>
          <button aria-pressed={trial} onClick={() => setShortcut(false)}>
            {t("웹 앱 · 실험", "Веб · Тест")}
          </button>
        </div>
      )}
      {(shortcut || trial) && <Export choice={choice} />}
      {shortcut && <Address key={url} url={url} />}
      <ol className={css.steps}>
        {list.map((s, i) => (
          <li key={i}>
            <span aria-hidden="true">
              {i === 2 ? (
                <img src={src} width="40" height="40" alt="" />
              ) : (
                <Icon
                  name={
                    i === 0
                      ? shortcut
                        ? "album"
                        : "home"
                      : shortcut
                        ? "plus"
                        : "share"
                  }
                  size={26}
                />
              )}
            </span>
            <div>
              <b>{i + 1}</b> {s}
            </div>
          </li>
        ))}
      </ol>
      {!shortcut && (
        <a
          className="primary"
          target="_blank"
          rel="noopener noreferrer"
          href={url}
        >
          {t("설치 페이지 열기", "Открыть страницу установки")}
        </a>
      )}
      {!shortcut && <Address key={url} url={url} />}
      <small>
        {t(
          "새 아이콘으로 실행과 로그인을 확인하기 전에는 기존 아이콘을 지우지 마세요. 홈 화면의 사진은 다른 사람에게 보일 수 있어요.",
          "Не удаляй прежний значок до проверки запуска и входа. Фото на экране «Домой» могут увидеть другие.",
        )}
      </small>
      {builtin && (
        <button className="secondary" onClick={() => setShortcut(!shortcut)}>
          {shortcut
            ? t("Safari 설치 방법", "Установка через Safari")
            : t(
                "이미지 저장 및 단축어 방법",
                "Скачать значок или создать команду",
              )}
        </button>
      )}
      <button className="link" onClick={back}>
        {t("아이콘 목록으로", "К значкам")}
      </button>
    </div>
  );
}
