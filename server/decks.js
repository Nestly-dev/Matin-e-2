// Cards for the question games, and words for Draw & guess.
// Cards with "options" are tap-to-answer (you score a match when you both pick the same);
// cards without are open questions: you each type an answer, then both are revealed.
// In the "Who's more likely" deck, the two options are the two players' names.

const wyr = [
  ["Watch only comedies for a year", "Only thrillers for a year"],
  ["Have a movie night every Friday", "A surprise date every month"],
  ["Live inside a Pixar movie", "Live inside a Marvel movie"],
  ["Travel back to see your parents meet", "Jump 20 years ahead to see us"],
  ["Always know the ending of every film", "Never be able to rewatch anything"],
  ["A cosy cabin in the mountains", "A little house by the beach"],
  ["Cook dinner together every night", "Eat out every night"],
  ["Be able to talk to animals", "Speak every language"],
  ["Have a pause button for life", "A rewind button for life"],
  ["Road trip with no plan", "A perfectly planned holiday"],
  ["Give up music", "Give up movies"],
  ["Breakfast in bed", "Dinner under the stars"],
  ["Be famous", "Be quietly rich"],
  ["Always be 10 minutes early", "Always be 10 minutes late"],
  ["Rewatch your favourite movie forever", "Only ever see new ones"],
  ["Live in Kigali", "Live in Mauritius"],
  ["Have a dog", "Have a cat"],
  ["Know what I'm thinking", "Have me know what you're thinking"],
  ["Dance badly in public", "Sing badly in public"],
  ["A big wedding", "A tiny wedding with just family"],
  ["Spend a day as me", "Spend a day as your favourite actor"],
  ["Never feel cold again", "Never feel tired again"],
  ["Popcorn sweet", "Popcorn salty"],
  ["Sunrise together", "Sunset together"],
  ["Win an Oscar", "Win a Grammy"],
];

const tot = [
  ["Movie at home", "Movie at the cinema"], ["Morning person", "Night owl"], ["Texting", "Calling"],
  ["Mountains", "Ocean"], ["Rom-com", "Horror"], ["Coffee", "Tea"], ["Pizza", "Burgers"],
  ["Subtitles on", "Subtitles off"], ["Series binge", "One long movie"], ["Plans", "Spontaneous"],
  ["Rain", "Sunshine"], ["Big party", "Small dinner"], ["Chocolate", "Ice cream"], ["Books", "Podcasts"],
  ["Hugs", "Kisses"], ["Old songs", "New songs"], ["Window seat", "Aisle seat"], ["City", "Countryside"],
  ["Spicy", "Mild"], ["Early to bed", "Up all night"], ["Sneakers", "Sandals"], ["Sweet", "Savoury"],
];

const likely = [
  "cry during a movie", "fall asleep first on movie night", "forget an anniversary", "plan the perfect date",
  "eat the last slice", "laugh at the wrong moment", "talk through the whole film", "say sorry first",
  "get lost with GPS on", "become famous", "spend all their money on food", "adopt a stray animal",
  "win an argument", "start a dance party", "pick the movie we end up watching", "check their phone mid-movie",
  "sing in the shower", "remember every detail of our first date", "be late", "fall for a scary movie jump scare",
  "start a business", "cook something amazing", "binge a whole series in one weekend", "text first after a fight",
];

const deep = [
  "What's a moment with me you'd love to live again?",
  "What's something small I do that makes your day better?",
  "Which movie feels like our relationship? Why?",
  "What's a dream you haven't told many people?",
  "What did you think of me the first time we met?",
  "Where do you see us in five years?",
  "What's a song that makes you think of me?",
  "What's something you'd like us to try together this year?",
  "When do you feel most loved?",
  "What's a fear you've overcome?",
  "Which movie character are you most like?",
  "What's the best advice anyone ever gave you?",
  "What's one thing you've learned from me?",
  "If we made a movie about us, what would it be called?",
  "What's your favourite memory from when you were little?",
  "What makes you feel at home?",
  "What's a habit of mine you secretly love?",
  "What would your perfect lazy Sunday with me look like?",
  "What's something you're proud of this month?",
  "Which place in the world do you want us to go together?",
  "What's a movie you'd want me to watch to understand you?",
  "What's one thing you wish I asked you more often?",
];

const movie = [
  "What's the first movie you remember seeing?",
  "Which movie could you watch a hundred times?",
  "Which movie scene always gets you, every time?",
  "Best movie snack, and you have to defend it.",
  "Which film would you erase from your memory just to watch it fresh?",
  "Which movie villain is secretly right?",
  "Who would play you in a movie about your life?",
  "Which movie world would you live in for a week?",
  "What's a movie everyone loves that you don't?",
  "What's the scariest movie you've ever finished?",
  "Which movie couple are we most like?",
  "What should be our next movie night theme?",
  "Which movie ending would you change?",
  "What's a guilty-pleasure movie you love?",
  "What's the best movie soundtrack ever?",
  "Pick a movie for me to watch next, and tell me why.",
];

module.exports = {
  questions: [
    { id: "wyr", name: "Would you rather", blurb: "Pick one each, see if you match.", cards: wyr.map((o) => ({ text: "Would you rather…", options: o })) },
    { id: "tot", name: "This or that", blurb: "Quick-fire. Do you think alike?", cards: tot.map((o) => ({ text: "This or that?", options: o })) },
    { id: "likely", name: "Who's more likely to…", blurb: "Point at each other. Agree?", cards: likely.map((t) => ({ text: `Who's more likely to ${t}?`, options: ["{0}", "{1}"], who: true })) },
    { id: "deep", name: "Deep talk", blurb: "Type your answers, reveal together.", cards: deep.map((text) => ({ text })) },
    { id: "movie", name: "Movie talk", blurb: "Questions for film lovers.", cards: movie.map((text) => ({ text })) },
  ],
  drawWords: [
    "popcorn", "cinema", "pizza", "rainbow", "guitar", "elephant", "rocket", "umbrella", "sunflower", "castle",
    "dragon", "bicycle", "volcano", "penguin", "lighthouse", "camera", "snowman", "robot", "butterfly", "banana",
    "mountain", "airplane", "ghost", "crown", "anchor", "cactus", "headphones", "monkey", "wolf", "sword",
    "moon", "hamburger", "giraffe", "pirate", "train", "kite", "heart", "spider", "island", "candle",
    "tent", "octopus", "piano", "zebra", "lion", "beach", "cake", "glasses", "clock", "football",
  ],
};
