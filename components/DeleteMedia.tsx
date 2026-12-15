"use client";
import { useState } from "react";
import type { Media } from "../lib/model";
import { canRemove } from "../lib/album";
import { check, db } from "../lib/db";
import { flushCleanup } from "../lib/mediaActions";
import { useLocale } from "./Language";
import { useRoom } from "./room";
import { Dialog, Icon, Notice, useAction } from "./ui";
import { clearMediaCache } from "./useSignedUrl";
import styles from "./Album.module.css";

export function DeleteMedia({
  items,
  onCancel,
  onDone,
}: {
  items: Media[];
  onCancel: () => void;
  onDone: (removed: string[]) => void;
}) {
  const { uid, space, refresh, notify } = useRoom();
  const action = useAction();
  const { t } = useLocale();
  const [progress, setProgress] = useState(0);
  const selected = new Set(items.map((item) => item.id));
  const linked = space.placeMedia.some((link) => selected.has(link.media_id));
  const allowed =
    items.length > 0 &&
    items.every((m) => canRemove(m, uid, space.couple.cover_path));
  function remove() {
    if (!allowed) return;
    void action.run(async () => {
      const removed: string[] = [];
      try {
        for (let start = 0; start < items.length; start += 40) {
          const batch = items.slice(start, start + 40);
          const ids = (
            check(
              await db()
                .from("media")
                .delete()
                .eq("author_id", uid)
                .in(
                  "id",
                  batch.map((m) => m.id),
                )
                .select("id"),
            ) ?? []
          ).map((r) => r.id);
          removed.push(...ids);
          clearMediaCache(batch.flatMap((m) => [m.path, m.thumbnail_path]));
          setProgress(removed.length);
        }
      } catch {
        if (!removed.length) {
          await refresh();
          throw new Error(
            t(
              "삭제 여부를 확인하지 못했어요. 연결 후 앨범을 확인해 주세요.",
              "Не удалось проверить удаление. Проверь альбом после подключения.",
            ),
          );
        }
      }
      await refresh();
      if (!removed.length) {
        onCancel();
        notify(
          t(
            "이미 삭제됐거나 삭제할 수 없는 항목이에요.",
            "Эти файлы уже удалены или их нельзя удалить.",
          ),
        );
        return;
      }
      const done = await flushCleanup(uid);
      onDone(removed);
      notify(
        removed.length < items.length
          ? t(
              removed.length + "개만 삭제했어요. 나머지 항목을 확인해 주세요.",
              `Удалено ${removed.length} из ${items.length}. Проверь остальные файлы.`,
            )
          : done
            ? t(
                removed.length + "개를 삭제했어요.",
                "Удалено файлов · " + removed.length,
              )
            : t(
                "앨범에서 삭제했어요. 파일 정리는 연결되면 다시 시도할게요.",
                "Удалено из альбома. Очистка хранилища продолжится после подключения.",
              ),
      );
    });
  }
  return (
    <Dialog
      title={
        items.length === 1
          ? t("이 추억을 삭제할까요?", "Удалить этот файл?")
          : t(
              items.length + "개를 삭제할까요?",
              `Удалить выбранные файлы (${items.length})?`,
            )
      }
      onClose={() => {
        if (!action.busy) onCancel();
      }}
    >
      <div className="stack">
        {allowed && linked && (
          <p>
            {t(
              "맛집에 연결된 사진이 있어요. 여기서 삭제하면 해당 장소와 데이트에서도 사라져요. 원본을 남기려면 맛집 상세에서 사진을 빼 주세요.",
              "Связанные снимки исчезнут и из места, и из свидания. Чтобы сохранить оригинал, просто отвяжи фото в карточке места.",
            )}
          </p>
        )}
        <p>
          {allowed
            ? t(
                "삭제하면 두 사람의 앨범에서 모두 사라져요. 되돌릴 수 없어요.",
                "Файлы исчезнут у вас обоих. Восстановить их не получится.",
              )
            : t(
                "직접 올린 사진과 영상만 삭제할 수 있어요. 프로필로 쓰는 사진은 먼저 변경해 주세요.",
                "Удалять можно только свои фото и видео. Сначала смени фото профиля.",
              )}
        </p>
        <Notice text={action.error} />
        <div className={styles.confirm}>
          <button
            className="secondary"
            disabled={action.busy}
            onClick={onCancel}
          >
            {t("취소", "Отмена")}
          </button>
          <button
            className={styles.remove}
            disabled={action.busy || !allowed}
            onClick={remove}
          >
            <Icon name="trash" size={17} />
            {action.busy
              ? t(
                  `${progress} / ${items.length} 삭제 중`,
                  `Удаление ${progress} / ${items.length}`,
                )
              : t("삭제하기", "Удалить")}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
