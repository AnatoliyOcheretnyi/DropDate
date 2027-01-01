import type { Metadata } from "next";

const pages = {
  "/privacy": {
    title: "Приватність",
    description:
      "Що DropDate зберігає про тебе, кому передаються дані і чого в застосунку немає.",
  },
  "/terms": {
    title: "Умови користування",
    description:
      "Правила DropDate: з якого віку можна користуватися сервісом і чого в ньому не можна.",
  },
  "/support": {
    title: "Підтримка",
    description:
      "Як написати в підтримку DropDate, якщо щось не працює або є запитання.",
  },
  "/account/delete": {
    title: "Видалення акаунта",
    description:
      "Як видалити акаунт DropDate, які дані зникають і що робити, якщо застосунку вже немає.",
  },
  "/mood": {
    title: "Фільм за настроєм",
    description:
      "Відповідай на кілька запитань про настрій, час і компанію, щоб підібрати фільм.",
  },
  "/bridge": {
    title: "Міст між кінокультурами",
    description:
      "Увійди, щоб переглянути добірку фільмів із різних країн і вибрати, з чого почати знайомство з їхнім кіно.",
  },
  "/world": {
    title: "Світ кіно",
    description:
      "Обертай глобус, обери країну й досліджуй її кіно.",
  },
  "/vibe": {
    title: "Пошук за асоціацією",
    description:
      "Опиши своїми словами, що хочеш подивитись, і знайди фільм або серіал.",
  },
  "/changelog": {
    title: "Що нового на сайті",
    description:
      "Переглянь, що змінилося у вебверсії DropDate з кожним оновленням.",
  },
  "/calendar": {
    title: "Премʼєри фільмів і серіалів",
    description:
      "Прем’єри фільмів, серіалів і нових сезонів по днях, а ще дати релізів із твоїх підписок.",
  },
  "/games": {
    title: "Зала кіноігор",
    description:
      "Обери гру й перевір, як добре ти пам’ятаєш кадри, акторів і дати виходу фільмів.",
  },
  "/games/frame": {
    title: "Кадр дня",
    description:
      "Впізнай фільм дня за одним кадром: шість спроб, і щоразу видно більше. Одна гра на добу для всіх.",
  },
  "/games/people": {
    title: "Люди кіно",
    description:
      "Поєднуй акторів і режисерів із фільмами, над якими вони працювали.",
  },
  "/games/akinator": {
    title: "Кіноакінатор",
    description:
      "Задумай фільм і відповідай на запитання. Гра спробує вгадати його за твоїми відповідями.",
  },
  "/games/battle": {
    title: "Кінодуель",
    description:
      "Порівняй два фільми й вгадай, який вийшов раніше або має вищий рейтинг.",
  },
  "/games/blitz": {
    title: "Вгадай за кадром",
    description:
      "Переглянь десять кадрів і спробуй впізнати фільм за кожним із них.",
  },
  "/games/wheel": {
    title: "Колесо вечора",
    description:
      "Увійди й крутни колесо. Воно обере для тебе щось на вечір зі списку «Хочу подивитись».",
  },
  "/games/friend-taste": {
    title: "Смак друга",
    description:
      "Увійди у свій акаунт, обери друга й вгадай, який із двох фільмів він оцінив вище.",
  },
  "/games/year": {
    title: "Вгадай рік",
    description:
      "Спробуй вгадати, у якому році вийшов кожен фільм.",
  },
  "/games/timeline": {
    title: "Хронологія кіно",
    description:
      "Розстав фільми за датою виходу від найстарішого до найновішого.",
  },
};

export function pageMetadata(path: keyof typeof pages): Metadata {
  const { title, description } = pages[path];
  const cardTitle = `${title} — DropDate`;

  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: {
      type: "website",
      locale: "uk_UA",
      siteName: "DropDate",
      url: path,
      title: cardTitle,
      description,
      images: ["/opengraph-image"],
    },
    twitter: {
      card: "summary_large_image",
      title: cardTitle,
      description,
      images: ["/twitter-image"],
    },
  };
}
