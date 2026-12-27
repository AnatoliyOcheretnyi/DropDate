import { SupportContact } from "../../../src/features/legal/SupportContact";
import { LegalScreen } from "../../../src/features/legal/screens/LegalScreen";
import { pageMetadata } from "../../../src/shared/lib/pageMetadata";

export const metadata = pageMetadata("/account/delete");

export default function DeleteAccountPage() {
  return (
    <LegalScreen
      eyebrow="Акаунт"
      title="Видалення акаунта"
      intro="Ти можеш назавжди видалити акаунт DropDate разом із пов’язаними з ним даними. Відновити їх після цього неможливо."
      sections={[
        {
          heading: "У застосунку",
          body: (
            <>
              <p>
                Відкрий «Профіль → Налаштування та підтримка → Видалити акаунт», введи поточне
                секретне слово (пароль) і підтверди видалення.
              </p>
              <p>На самому сайті кнопки видалення поки немає.</p>
            </>
          ),
        },
        {
          heading: "Що зникає",
          body: (
            <ul>
              <li>профіль;</li>
              <li>списки та оцінки;</li>
              <li>прогрес перегляду;</li>
              <li>дружні зв’язки;</li>
              <li>створені тобою спільні списки.</li>
            </ul>
          ),
        },
        {
          heading: "Якщо застосунку вже немає",
          body: (
            <>
              <p>
                Попроси видалити акаунт листом. Надішли його з тієї пошти, на яку зареєстрований
                акаунт, і напиши, що хочеш його видалити. Секретне слово в листі не вказуй.
              </p>
              <SupportContact subject="Видалення акаунта DropDate" />
            </>
          ),
        },
      ]}
    />
  );
}
