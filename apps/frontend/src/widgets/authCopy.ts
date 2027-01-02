// Web only: libs/shared/src/strings.ts is shared with the phone app.
import type { PasswordRule } from "../shared/lib/passwordRules";
import { titleWord } from "../shared/lib/titleWord";

const plural = new Intl.PluralRules("uk");

export const authCopy = {
  saveReason: (count: number, moviesOnly: boolean) => {
    if (!moviesOnly) return `Збережи ${count} ${titleWord(count)}`;
    const form = plural.select(count);
    return `Збережи ${count} ${form === "one" ? "фільм" : form === "few" ? "фільми" : "фільмів"}`;
  },
  remindReason: "Нагадування про прем’єри під дзвіночком",
  playReason: "Грай із друзями",
  friendsReason: "Додавай друзів і грай разом",
  generalReason: "Зберігай список і бач нагадування під дзвіночком",
  show: "Показати",
  hide: "Сховати",
  rules: {
    length: "Щонайменше 8 символів",
    upper: "Велика латинська літера (A–Z)",
    lower: "Мала латинська літера (a–z)",
    digit: "Цифра (0–9)",
    special: "Інший знак, наприклад ! або ?",
  } satisfies Record<PasswordRule, string>,
  ruleMet: "виконано",
  ruleUnmet: "ще ні",
  emailEmpty: "Введи email.",
  passwordEmpty: "Введи пароль.",
  passwordUnmet: "Пароль ще не відповідає вимогам нижче.",
  sentTo: "Лист із посиланням для підтвердження пішов на",
  sentNext: "Відкрий його, щоб активувати акаунт.",
  unverifiedBefore: "Пошту",
  unverifiedAfter: "ще не підтверджено.",
  unverifiedNext: "Відкрий посилання з листа або надішли лист ще раз.",
  resendTooSoon: "Лист уже надсилали. Зачекай трохи перед повтором.",
  legalLabel: "Документи",
  terms: "Умови користування",
  privacy: "Політика конфіденційності",
  forgotLink: "Не пам’ятаєш пароль?",
  wrongCredentials: "Неправильний email або пароль.",
  verifyUnavailable: "Не вдалося перевірити посилання. Спробуй ще раз за хвилину.",
  verifiedNotice: "Email підтверджено. Увійди, щоб побачити свій список.",
  verifiedText: "Увійди, щоб побачити свій список.",
};
