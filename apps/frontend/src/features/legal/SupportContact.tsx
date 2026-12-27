// NEXT_PUBLIC_* is inlined at build time, and only when written out literally.
export function supportEmail(): string | null {
  return process.env.NEXT_PUBLIC_SUPPORT_EMAIL?.trim() || null;
}

export function SupportContact({ subject }: { subject?: string }) {
  const email = supportEmail();
  if (!email) {
    return <p>Адреса підтримки скоро з’явиться на цій сторінці. Поки що написати нам листом не вийде.</p>;
  }

  const query = subject ? `?subject=${encodeURIComponent(subject)}` : "";
  return (
    <p>
      Пиши на <a href={`mailto:${email}${query}`}>{email}</a>.
    </p>
  );
}
