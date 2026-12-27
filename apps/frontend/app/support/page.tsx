import Link from "next/link";
import { SupportContact } from "../../src/features/legal/SupportContact";
import { LegalScreen } from "../../src/features/legal/screens/LegalScreen";
import { pageMetadata } from "../../src/shared/lib/pageMetadata";

export const metadata = pageMetadata("/support");

export default function SupportPage() {
  return (
    <LegalScreen
      eyebrow="Допомога"
      title="Підтримка"
      intro="Щось не працює, є запитання чи скарга? Ось куди звернутися."
      sections={[
        {
          heading: "Написати нам",
          body: <SupportContact />,
        },
        {
          heading: "Корисні сторінки",
          body: (
            <ul>
              <li>
                <Link href="/account/delete">Як видалити акаунт</Link>
              </li>
              <li>
                <Link href="/privacy">Приватність</Link>
              </li>
              <li>
                <Link href="/terms">Умови користування</Link>
              </li>
            </ul>
          ),
        },
      ]}
    />
  );
}
