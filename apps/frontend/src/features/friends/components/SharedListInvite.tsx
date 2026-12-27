import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { fetchWithAuth } from "../../../shared/state/auth";
import type { useFriends } from "../hooks/useFriends";

export function SharedListInvite({
  userId,
  listId,
  listName,
  friends,
}: {
  userId: string;
  listId: string;
  listName: string;
  friends: ReturnType<typeof useFriends>["friends"];
}) {
  const client = useQueryClient();
  const [friendId, setFriendId] = useState("");
  const selectRef = useRef<HTMLSelectElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const sent = useRef(false);
  const add = useMutation({
    // Offline has to fail with a message, not wait in a queue.
    networkMode: "always",
    mutationFn: async (memberId: string) => {
      const response = await fetchWithAuth(
        "/api/social/lists/members",
        {
          method: "POST",
          wake: "repeat",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ listId, userId: memberId, role: "editor" }),
        },
        userId,
      );
      if (!response.ok) throw new Error("add member failed");
    },
    onSuccess: () => {
      setFriendId("");
      void client.invalidateQueries({ queryKey: ["shared-lists", userId] });
    },
  });

  // Disabling the focused button drops focus to the page: bring it back.
  useEffect(() => {
    if (add.isPending || !sent.current) return;
    sent.current = false;
    const active = document.activeElement;
    if (active && active !== document.body && active !== buttonRef.current) return;
    (add.isError ? buttonRef : selectRef).current?.focus({ preventScroll: true });
  }, [add.isPending, add.isError]);

  return (
    <>
      <div className="social-list-invite">
        <select
          ref={selectRef}
          aria-label={`Друг для списку «${listName}»`}
          value={friendId}
          disabled={add.isPending}
          onChange={(event) => {
            setFriendId(event.target.value);
            add.reset();
          }}
        >
          <option value="">Додати друга</option>
          {friends.map((friend) => (
            <option key={friend.user.id} value={friend.user.id}>
              {friend.user.username || friend.user.email}
            </option>
          ))}
        </select>
        <button
          ref={buttonRef}
          aria-label={`Додати друга до списку «${listName}»`}
          disabled={!friendId || add.isPending}
          onClick={() => {
            sent.current = true;
            add.mutate(friendId);
          }}
        >
          +
        </button>
      </div>
      {add.isError ? (
        <p className="social-list-invite__error" role="alert">
          Не вдалося додати друга. Спробуй ще раз.
        </p>
      ) : null}
    </>
  );
}
