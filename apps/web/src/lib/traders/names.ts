import type { Address } from "./types";

/**
 * Nicknames for wallets with no claimed handle and no ENS name: an adjective and a noun picked by the first two
 * bytes of the address (256 × 256 = 65,536 combinations), so the same wallet always gets the same name. They're
 * labels, not descriptions: "Steady" says nothing about how a wallet trades. The short address is always shown
 * beside them, because two wallets can still share a nickname.
 */
export const ADJECTIVES = [
  "Amber", "Ancient", "Arctic", "Ashen", "Autumn", "Azure", "Balmy", "Bold", "Brave", "Breezy", "Bright", "Brisk",
  "Bronze", "Calm", "Candid", "Cedar", "Cheery", "Chilly", "Cinder", "Citrine", "Civic", "Clear", "Clever", "Cloudy",
  "Coastal", "Cobalt", "Copper", "Coral", "Cosmic", "Cozy", "Crimson", "Crisp", "Curious", "Dapper", "Dawn", "Deft",
  "Desert", "Dewy", "Distant", "Dusky", "Dusty", "Eager", "Early", "Earnest", "Eastern", "Ebony", "Electric",
  "Elder", "Ember", "Emerald", "Even", "Fabled", "Fair", "Fallow", "Feathered", "Fern", "Fiery", "Fine", "Fleet",
  "Floral", "Foggy", "Forest", "Frank", "Free", "Fresh", "Frosty", "Gentle", "Gilded", "Glacial", "Glad", "Gleaming",
  "Golden", "Graceful", "Granite", "Grand", "Gusty", "Hale", "Hardy", "Hazel", "Hearty", "Hidden", "Highland",
  "Hollow", "Honest", "Humble", "Icy", "Indigo", "Inland", "Iron", "Island", "Ivory", "Jade", "Jolly", "Jovial",
  "Keen", "Kind", "Lakeside", "Lavender", "Leafy", "Level", "Light", "Lilac", "Linen", "Lively", "Lofty", "Loyal",
  "Lucid", "Lunar", "Lush", "Magnetic", "Maple", "Marble", "Marine", "Meadow", "Mellow", "Merry", "Midnight", "Mild",
  "Minted", "Misty", "Modest", "Mossy", "Nimble", "Noble", "Nordic", "Northern", "Oaken", "Ocean", "Ochre", "Olive",
  "Onyx", "Open", "Orchid", "Pale", "Patient", "Pearl", "Pebble", "Peppery", "Pine", "Placid", "Plucky", "Polar",
  "Polished", "Prairie", "Prime", "Proud", "Quick", "Quiet", "Radiant", "Rainy", "Rapid", "Ready", "Regal", "Rocky",
  "Rosy", "Royal", "Ruby", "Rugged", "Russet", "Rustic", "Saffron", "Sage", "Sandy", "Sapphire", "Scarlet", "Serene",
  "Shady", "Sharp", "Shining", "Silent", "Silken", "Silver", "Simple", "Sleek", "Slate", "Smooth", "Snowy", "Solar",
  "Solid", "Sonic", "Southern", "Spare", "Sparkling", "Spirited", "Spring", "Steady", "Stellar", "Still", "Stoic",
  "Stone", "Stormy", "Sturdy", "Summer", "Sunny", "Swift", "Tawny", "Teal", "Tender", "Tidal", "Timber", "Topaz",
  "Tranquil", "Tropic", "True", "Tidy", "Umber", "Upbeat", "Upland", "Urban", "Valiant", "Velvet", "Verdant",
  "Vernal", "Vivid", "Warm", "Wandering", "Western", "Whimsical", "Wild", "Willow", "Windy", "Winter", "Wise",
  "Witty", "Woven", "Young", "Zesty", "Zippy", "Zen", "Alpine", "Astral", "Basalt", "Birch", "Blissful", "Boreal",
  "Buoyant", "Cerulean", "Chalk", "Charcoal", "Cherry", "Clay", "Cocoa", "Cotton", "Dune", "Glossy", "Harbor",
  "Heather", "Honey", "Lemon", "Lucky", "Mango", "Mosaic", "Navy", "Nutmeg", "Opal", "Paper",
] as const;

export const NOUNS = [
  "Albatross", "Alder", "Anchor", "Antelope", "Aspen", "Atlas", "Aurora", "Avocet", "Badger", "Bay", "Beacon",
  "Bear", "Beaver", "Beetle", "Birch", "Bison", "Bluff", "Boulder", "Brook", "Buffalo", "Butte", "Canyon",
  "Cardinal", "Caribou", "Cedar", "Cliff", "Cloud", "Clover", "Comet", "Condor", "Coral", "Cormorant", "Cougar",
  "Cove", "Coyote", "Crane", "Creek", "Crest", "Cricket", "Crow", "Cypress", "Dale", "Delta", "Dolphin", "Dove",
  "Dune", "Eagle", "Egret", "Elk", "Elm", "Ember", "Falcon", "Fern", "Finch", "Fjord", "Flint", "Forge", "Fox",
  "Gale", "Garnet", "Gazelle", "Geyser", "Glacier", "Glade", "Grove", "Gull", "Harbor", "Hare", "Hawk", "Heath",
  "Heron", "Hill", "Hollow", "Horizon", "Ibis", "Iris", "Island", "Jackal", "Jaguar", "Jay", "Juniper", "Kestrel",
  "Kite", "Koala", "Lagoon", "Lake", "Lantern", "Lark", "Laurel", "Ledge", "Lemur", "Leopard", "Lily", "Lion",
  "Lynx", "Magpie", "Mallard", "Maple", "Marsh", "Marten", "Meadow", "Mesa", "Mink", "Moose", "Moss", "Moth",
  "Narwhal", "Newt", "Oak", "Ocelot", "Orca", "Oriole", "Osprey", "Otter", "Owl", "Panther", "Peak", "Pebble",
  "Pelican", "Penguin", "Pine", "Plover", "Pond", "Poplar", "Prairie", "Puffin", "Puma", "Quail", "Quarry", "Rabbit",
  "Raven", "Reef", "Ridge", "River", "Robin", "Rook", "Sable", "Salmon", "Sandpiper", "Seal", "Shore", "Shrike",
  "Skylark", "Slate", "Sparrow", "Spruce", "Squirrel", "Starling", "Stork", "Stream", "Summit", "Swallow", "Swan",
  "Swift", "Tapir", "Teal", "Tern", "Thicket", "Thistle", "Thrush", "Tiger", "Trail", "Trout", "Tundra", "Turtle",
  "Valley", "Vale", "Viper", "Vole", "Walrus", "Warbler", "Wave", "Wolf", "Wombat", "Wren", "Yak", "Yarrow", "Zebra",
  "Zephyr", "Acorn", "Agate", "Alpaca", "Arrow", "Basin", "Bramble", "Breeze", "Cactus", "Cairn", "Canary",
  "Cascade", "Cavern", "Cheetah", "Chestnut", "Cinder", "Cobra", "Current", "Dingo", "Drift", "Ermine", "Estuary",
  "Ferret", "Firefly", "Flamingo", "Forest", "Frost", "Gecko", "Gibbon", "Goose", "Granite", "Grouse", "Gully",
  "Hedgehog", "Hornbill", "Husky", "Iguana", "Impala", "Jasper", "Kingfisher", "Kiwi", "Lemming", "Lichen", "Llama",
  "Lotus", "Mantis", "Marmot", "Meerkat", "Minnow", "Mongoose", "Mustang", "Nebula", "Nightjar", "Oasis", "Opal",
  "Orchid", "Panda", "Parrot", "Pinnacle", "Plateau", "Quokka", "Rapids", "Redwood", "Sequoia", "Shoal", "Sierra",
  "Snipe", "Spring", "Stallion", "Steppe", "Sycamore", "Tamarin", "Tide", "Toucan", "Willow", "Woodpecker", "Pika",
  "Bobcat",
] as const;

export function walletName(address: Address): string {
  const h = address.toLowerCase();
  return `${ADJECTIVES[parseInt(h.slice(2, 4), 16)]} ${NOUNS[parseInt(h.slice(4, 6), 16)]}`;
}

/** The name a wallet goes by: its claimed X handle, else its ENS name, else its nickname. */
export function displayName(address: Address, opts: { handle?: string; ens?: string } = {}): string {
  if (opts.handle) return `@${opts.handle}`;
  if (opts.ens) return opts.ens;
  return walletName(address);
}

export const shortAddress = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
