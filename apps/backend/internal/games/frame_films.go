package games

// frameFilm is one entry of the «Кадр дня» list. Year is the release year TMDB
// is expected to report: it guards against a wrong id.
type frameFilm struct {
	id   int
	year int
}

// frameFilms is walked by UTC day number modulo its length, so a film does not
// repeat within a cycle. Changing the length or the order of this list changes
// the film of the current day. The title must be easy to type: the answer field
// searches from two characters, which rules out films such as «M» and «8½».
var frameFilms = []frameFilm{
	{808, 2001},    // Shrek
	{578, 1975},    // Jaws
	{15, 1941},     // Citizen Kane
	{601, 1982},    // E.T. the Extra-Terrestrial
	{672, 2002},    // Harry Potter and the Chamber of Secrets
	{338, 2003},    // Good Bye, Lenin!
	{118, 2005},    // Charlie and the Chocolate Factory
	{77338, 2011},  // The Intouchables
	{101, 1994},    // Léon: The Professional
	{758866, 2021}, // Drive My Car
	{207, 1989},    // Dead Poets Society
	{2062, 2007},   // Ratatouille
	{82702, 2014},  // How to Train Your Dragon 2
	{767, 2009},    // Harry Potter and the Half-Blood Prince
	{1573, 1990},   // Die Hard 2
	{10515, 1986},  // Castle in the Sky
	{508442, 2020}, // Soul
	{872585, 2023}, // Oppenheimer
	{68718, 2012},  // Django Unchained
	{671, 2001},    // Harry Potter and the Philosopher's Stone
	{872, 1952},    // Singin' in the Rain
	{361743, 2022}, // Top Gun: Maverick
	{105864, 2015}, // The Good Dinosaur
	{510, 1975},    // One Flew Over the Cuckoo's Nest
	{99, 1999},     // All About My Mother
	{51876, 2011},  // Limitless
	{10193, 2010},  // Toy Story 3
	{914, 1940},    // The Great Dictator
	{3170, 1942},   // Bambi
	{13, 1994},     // Forrest Gump
	{5925, 1963},   // The Great Escape
	{10020, 1991},  // Beauty and the Beast
	{533, 2005},    // Wallace & Gromit: The Curse of the Were-Rabbit
	{74643, 2011},  // The Artist
	{694, 1980},    // The Shining
	{36557, 2006},  // Casino Royale
	{807, 1995},    // Seven
	{354912, 2017}, // Coco
	{272, 2005},    // Batman Begins
	{1417, 2006},   // Pan's Labyrinth
	{120, 2001},    // The Lord of the Rings: The Fellowship of the Ring
	{120467, 2014}, // The Grand Budapest Hotel
	{12, 2003},     // Finding Nemo
	{129, 2001},    // Spirited Away
	{579974, 2022}, // RRR
	{2493, 1987},   // The Princess Bride
	{562, 1988},    // Die Hard
	{603, 1999},    // The Matrix
	{299534, 2019}, // Avengers: Endgame
	{239, 1959},    // Some Like It Hot
	{679, 1986},    // Aliens
	{278, 1994},    // The Shawshank Redemption
	{14, 1999},     // American Beauty
	{329, 1993},    // Jurassic Park
	{674, 2005},    // Harry Potter and the Goblet of Fire
	{1892, 1983},   // Star Wars: Episode VI – Return of the Jedi
	{548, 1950},    // Rashomon
	{12102, 1979},  // Kramer vs. Kramer
	{950, 2006},    // Ice Age: The Meltdown
	{637, 1997},    // Life Is Beautiful
	{424, 1993},    // Schindler's List
	{389, 1957},    // 12 Angry Men
	{777, 1937},    // La Grande Illusion
	{500, 1992},    // Reservoir Dogs
	{426, 1958},    // Vertigo
	{146233, 2013}, // Prisoners
	{49026, 2012},  // The Dark Knight Rises
	{157336, 2014}, // Interstellar
	{106, 1987},    // Predator
	{19, 1927},     // Metropolis
	{600, 1987},    // Full Metal Jacket
	{975, 1957},    // Paths of Glory
	{466272, 2019}, // Once Upon a Time in Hollywood
	{269, 1960},    // Breathless
	{27205, 2010},  // Inception
	{550, 1999},    // Fight Club
	{19995, 2009},  // Avatar
	{614, 1957},    // Wild Strawberries
	{539, 1960},    // Psycho
	{209274, 2013}, // Ida
	{240, 1974},    // The Godfather Part II
	{7345, 2007},   // There Will Be Blood
	{854, 1994},    // The Mask
	{8392, 1988},   // My Neighbor Totoro
	{324857, 2018}, // Spider-Man: Into the Spider-Verse
	{16869, 2009},  // Inglourious Basterds
	{4348, 2005},   // Pride & Prejudice
	{12445, 2011},  // Harry Potter and the Deathly Hallows – Part 2
	{38757, 2010},  // Tangled
	{809, 2004},    // Shrek 2
	{597, 1997},    // Titanic
	{24428, 2012},  // The Avengers
	{164, 1961},    // Breakfast at Tiffany's
	{8587, 1994},   // The Lion King
	{425, 2002},    // Ice Age
	{299536, 2018}, // Avengers: Infinity War
	{582, 2006},    // The Lives of Others
	{22, 2003},     // Pirates of the Caribbean: The Curse of the Black Pearl
	{98, 2000},     // Gladiator
	{330, 1997},    // The Lost World: Jurassic Park
	{15121, 1965},  // The Sound of Music
	{420817, 2019}, // Aladdin
	{9693, 2006},   // Children of Men
	{89, 1989},     // Indiana Jones and the Last Crusade
	{585, 2001},    // Monsters, Inc.
	{1865, 2011},   // Pirates of the Caribbean: On Stranger Tides
	{104, 1998},    // Run Lola Run
	{115, 1998},    // The Big Lebowski
	{961, 1926},    // The General
	{745, 1999},    // The Sixth Sense
	{55, 2000},     // Amores perros
	{857, 1998},    // Saving Private Ryan
	{374475, 2016}, // Toni Erdmann
	{797, 1966},    // Persona
	{14160, 2009},  // Up
	{580175, 2020}, // Another Round
	{76203, 2013},  // 12 Years a Slave
	{210577, 2014}, // Gone Girl
	{497, 1999},    // The Green Mile
	{673, 2004},    // Harry Potter and the Prisoner of Azkaban
	{10895, 1940},  // Pinocchio
	{502356, 2023}, // The Super Mario Bros. Movie
	{285, 2007},    // Pirates of the Caribbean: At World's End
	{105, 1985},    // Back to the Future
	{333339, 2018}, // Ready Player One
	{557, 2002},    // Spider-Man
	{11878, 1961},  // Yojimbo
	{1359, 2000},   // American Psycho
	{920, 2006},    // Cars
	{381284, 2016}, // Hidden Figures
	{121, 2002},    // The Lord of the Rings: The Two Towers
	{85, 1981},     // Raiders of the Lost Ark
	{109445, 2013}, // Frozen
	{5156, 1948},   // Bicycle Thieves
	{103, 1976},    // Taxi Driver
	{346, 1954},    // Seven Samurai
	{62, 1968},     // 2001: A Space Odyssey
	{406, 1995},    // La Haine
	{9659, 1979},   // Mad Max
	{155, 2008},    // The Dark Knight
	{12444, 2010},  // Harry Potter and the Deathly Hallows – Part 1
	{810, 2007},    // Shrek the Third
	{744, 1986},    // Top Gun
	{37799, 2010},  // The Social Network
	{165, 1989},    // Back to the Future Part II
	{901, 1931},    // City Lights
	{558, 2004},    // Spider-Man 2
	{440298, 2018}, // Cold War
	{149870, 2013}, // The Wind Rises
	{37165, 1998},  // The Truman Show
	{863, 1999},    // Toy Story 2
	{360814, 2016}, // Dangal
	{398818, 2017}, // Call Me by Your Name
	{45269, 2010},  // The King's Speech
	{86837, 2012},  // Amour
	{680, 1994},    // Pulp Fiction
	{122, 2003},    // The Lord of the Rings: The Return of the King
	{77, 2000},     // Memento
	{128, 1997},    // Princess Mononoke
	{152601, 2013}, // Her
	{426426, 2018}, // Roma
	{286217, 2015}, // The Martian
	{9662, 2003},   // The Triplets of Belleville
	{429, 1966},    // The Good, the Bad and the Ugly
	{378064, 2016}, // A Silent Voice
	{620, 1984},    // Ghostbusters
	{275, 1996},    // Fargo
	{439, 1960},    // La Dolce Vita
	{396535, 2016}, // Train to Busan
	{16859, 1989},  // Kiki's Delivery Service
	{4922, 2008},   // The Curious Case of Benjamin Button
	{12477, 1988},  // Grave of the Fireflies
	{1585, 1946},   // It's a Wonderful Life
	{146, 2000},    // Crouching Tiger, Hidden Dragon
	{196, 1990},    // Back to the Future Part III
	{147, 1959},    // The 400 Blows
	{771, 1990},    // Home Alone
	{423, 2002},    // The Pianist
	{640, 2002},    // Catch Me If You Can
	{490, 1957},    // The Seventh Seal
	{769, 1990},    // Goodfellas
	{20453, 2009},  // 3 Idiots
	{643, 1925},    // Battleship Potemkin
	{218, 1984},    // The Terminator
	{408, 1937},    // Snow White and the Seven Dwarfs
	{1124, 2006},   // The Prestige
	{10681, 2008},  // WALL-E
	{693134, 2024}, // Dune: Part Two
	{11216, 1988},  // Cinema Paradiso
	{675, 2007},    // Harry Potter and the Order of the Phoenix
	{792, 1986},    // Platoon
	{334533, 2016}, // Captain Fantastic
	{161, 2001},    // Ocean's Eleven
	{653, 1922},    // Nosferatu
	{76341, 2015},  // Mad Max: Fury Road
	{103663, 2012}, // The Hunt
	{64, 2002},     // Talk to Her
	{9502, 2008},   // Kung Fu Panda
	{348, 1979},    // Alien
	{1726, 2008},   // Iron Man
	{346698, 2023}, // Barbie
	{150540, 2015}, // Inside Out
	{19666, 2001},  // Lagaan
	{1422, 2006},   // The Departed
	{599, 1950},    // Sunset Boulevard
	{770, 1939},    // Gone with the Wind
	{631, 1927},    // Sunrise: A Song of Two Humans
	{11036, 2004},  // The Notebook
	{438631, 2021}, // Dune
	{87, 1984},     // Indiana Jones and the Temple of Doom
	{372058, 2016}, // Your Name
	{8358, 2000},   // Cast Away
	{245891, 2014}, // John Wick
	{5503, 1993},   // The Fugitive
	{7443, 2000},   // Chicken Run
	{433, 1964},    // Mary Poppins
	{11, 1977},     // Star Wars
	{12405, 2008},  // Slumdog Millionaire
	{79, 2002},     // Hero
	{996, 1944},    // Double Indemnity
	{453, 2001},    // A Beautiful Mind
	{3082, 1936},   // Modern Times
	{4935, 2004},   // Howl's Moving Castle
	{4977, 2006},   // Paprika
	{496243, 2019}, // Parasite
	{804, 1953},    // Roman Holiday
	{219, 2006},    // Volver
	{1891, 1980},   // Star Wars: Episode V – The Empire Strikes Back
	{489, 1997},    // Good Will Hunting
	{58, 2006},     // Pirates of the Caribbean: Dead Man's Chest
	{9470, 2004},   // Kung Fu Hustle
	{862, 1995},    // Toy Story
	{9806, 2004},   // The Incredibles
	{812, 1992},    // Aladdin
	{772, 1992},    // Home Alone 2: Lost in New York
	{11324, 2010},  // Shutter Island
	{10191, 2010},  // How to Train Your Dragon
	{9325, 1967},   // The Jungle Book
	{475557, 2019}, // Joker
	{11113, 1964},  // My Fair Lady
	{505192, 2018}, // Shoplifters
	{273248, 2015}, // The Hateful Eight
	{244786, 2014}, // Whiplash
	{954, 1996},    // Mission: Impossible
	{280, 1991},    // Terminator 2: Judgment Day
	{49444, 2011},  // Kung Fu Panda 2
	{18148, 1953},  // Tokyo Story
	{274, 1991},    // The Silence of the Lambs
	{569094, 2023}, // Spider-Man: Across the Spider-Verse
	{7857, 1973},   // Amarcord
	{238, 1972},    // The Godfather
	{545611, 2022}, // Everything Everywhere All at Once
	{630, 1939},    // The Wizard of Oz
	{313369, 2016}, // La La Land
	{947, 1962},    // Lawrence of Arabia
	{194, 2001},    // Amélie
}
