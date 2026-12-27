import Link from "next/link";
import { LegalScreen } from "../../src/features/legal/screens/LegalScreen";
import { pageMetadata } from "../../src/shared/lib/pageMetadata";

export const metadata = pageMetadata("/terms");

export default function TermsPage() {
  return (
    <LegalScreen
      eyebrow="Правила"
      title="Умови користування"
      intro="Кілька правил, щоб у DropDate всім було спокійно."
      sections={[
        {
          heading: "Вік",
          body: <p>Користуватися DropDate можна з 13 років.</p>,
        },
        {
          heading: "Чого не можна",
          body: (
            <ul>
              <li>ображати інших;</li>
              <li>видавати себе за іншу людину;</li>
              <li>надсилати спам;</li>
              <li>робити будь-що незаконне.</li>
            </ul>
          ),
        },
        {
          heading: "Що ми робимо з порушеннями",
          body: (
            <p>
              Імена, списки й повідомлення, які порушують ці правила, ми прибираємо. Акаунт
              порушника можемо закрити.
            </p>
          ),
        },
        {
          heading: "Скарги та блокування",
          body: (
            <p>
              Поскаржитись на людину й заблокувати її можна в застосунку. З іншими запитаннями
              звертайся в <Link href="/support">підтримку</Link>.
            </p>
          ),
        },
        {
          heading: "Твої дані",
          body: (
            <p>
              Що ми зберігаємо і кому передаємо, описано на сторінці{" "}
              <Link href="/privacy">«Приватність»</Link>.
            </p>
          ),
        },
      ]}
    />
  );
}
