-- D68 (proposed, the household's trip explorer of Nov 28, 2026): where each
-- resort is and how it reaches the parks without the bus, so the explorer
-- can narrow to "just Magic Kingdom resorts" or "on the Skyliner". Facts,
-- each with the owner's page it was read from and the day it was read, like
-- resort_perks (0032). Buses and shuttles are never stored: every resort
-- has them.
CREATE TABLE "resort_areas" (
	"resort_id" text PRIMARY KEY NOT NULL,
	"area" text NOT NULL,
	"source" text NOT NULL,
	"source_url" text NOT NULL,
	"observed_on" date NOT NULL,
	CONSTRAINT "resort_areas_area" CHECK ("resort_areas"."area" in ('magic_kingdom', 'epcot', 'animal_kingdom', 'disney_springs', 'espn'))
);
--> statement-breakpoint
CREATE TABLE "resort_transport" (
	"resort_id" text NOT NULL,
	"mode" text NOT NULL,
	"place" text NOT NULL,
	"transfers" integer DEFAULT 0 NOT NULL,
	"source" text NOT NULL,
	"source_url" text NOT NULL,
	"observed_on" date NOT NULL,
	CONSTRAINT "resort_transport_resort_id_mode_place_source_pk" PRIMARY KEY("resort_id","mode","place","source"),
	CONSTRAINT "resort_transport_transfers" CHECK ("resort_transport"."transfers" between 0 and 2),
	CONSTRAINT "resort_transport_mode" CHECK ("resort_transport"."mode" in ('monorail', 'skyliner', 'boat', 'walk')),
	CONSTRAINT "resort_transport_place" CHECK ("resort_transport"."place" in ('magic_kingdom', 'epcot', 'hollywood_studios', 'animal_kingdom', 'disney_springs', 'universal_studios', 'islands_of_adventure', 'epic_universe', 'volcano_bay', 'citywalk'))
);
--> statement-breakpoint
ALTER TABLE "resort_areas" ADD CONSTRAINT "resort_areas_resort_id_resorts_id_fk" FOREIGN KEY ("resort_id") REFERENCES "public"."resorts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resort_transport" ADD CONSTRAINT "resort_transport_resort_id_resorts_id_fk" FOREIGN KEY ("resort_id") REFERENCES "public"."resorts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint

-- Disney's own resort list sorts every resort into one of five areas
-- ("Wide World of Sports Resort Area" is espn), read Nov 28, 2026.
-- Universal sorts its hotels by price group only, so none has an area.
INSERT INTO resort_areas (resort_id, area, source, source_url, observed_on) VALUES
  ('wdw-grand-floridian', 'magic_kingdom', 'disney', 'https://disneyworld.disney.go.com/resorts/', '2026-11-28'),
  ('wdw-grand-floridian-villas', 'magic_kingdom', 'disney', 'https://disneyworld.disney.go.com/resorts/', '2026-11-28'),
  ('wdw-polynesian-village', 'magic_kingdom', 'disney', 'https://disneyworld.disney.go.com/resorts/', '2026-11-28'),
  ('wdw-polynesian-villas', 'magic_kingdom', 'disney', 'https://disneyworld.disney.go.com/resorts/', '2026-11-28'),
  ('wdw-contemporary', 'magic_kingdom', 'disney', 'https://disneyworld.disney.go.com/resorts/', '2026-11-28'),
  ('wdw-bay-lake-tower', 'magic_kingdom', 'disney', 'https://disneyworld.disney.go.com/resorts/', '2026-11-28'),
  ('wdw-wilderness-lodge', 'magic_kingdom', 'disney', 'https://disneyworld.disney.go.com/resorts/', '2026-11-28'),
  ('wdw-boulder-ridge-villas', 'magic_kingdom', 'disney', 'https://disneyworld.disney.go.com/resorts/', '2026-11-28'),
  ('wdw-copper-creek-villas', 'magic_kingdom', 'disney', 'https://disneyworld.disney.go.com/resorts/', '2026-11-28'),
  ('wdw-lakeshore-lodge', 'magic_kingdom', 'disney', 'https://disneyworld.disney.go.com/resorts/', '2026-11-28'),
  ('wdw-fort-wilderness-campsites', 'magic_kingdom', 'disney', 'https://disneyworld.disney.go.com/resorts/', '2026-11-28'),
  ('wdw-fort-wilderness-cabins', 'magic_kingdom', 'disney', 'https://disneyworld.disney.go.com/resorts/', '2026-11-28'),
  ('wdw-boardwalk-inn', 'epcot', 'disney', 'https://disneyworld.disney.go.com/resorts/', '2026-11-28'),
  ('wdw-boardwalk-villas', 'epcot', 'disney', 'https://disneyworld.disney.go.com/resorts/', '2026-11-28'),
  ('wdw-beach-club', 'epcot', 'disney', 'https://disneyworld.disney.go.com/resorts/', '2026-11-28'),
  ('wdw-beach-club-villas', 'epcot', 'disney', 'https://disneyworld.disney.go.com/resorts/', '2026-11-28'),
  ('wdw-yacht-club', 'epcot', 'disney', 'https://disneyworld.disney.go.com/resorts/', '2026-11-28'),
  ('wdw-caribbean-beach', 'epcot', 'disney', 'https://disneyworld.disney.go.com/resorts/', '2026-11-28'),
  ('wdw-riviera', 'epcot', 'disney', 'https://disneyworld.disney.go.com/resorts/', '2026-11-28'),
  ('wdw-all-star-movies', 'animal_kingdom', 'disney', 'https://disneyworld.disney.go.com/resorts/', '2026-11-28'),
  ('wdw-all-star-music', 'animal_kingdom', 'disney', 'https://disneyworld.disney.go.com/resorts/', '2026-11-28'),
  ('wdw-all-star-sports', 'animal_kingdom', 'disney', 'https://disneyworld.disney.go.com/resorts/', '2026-11-28'),
  ('wdw-animal-kingdom-lodge', 'animal_kingdom', 'disney', 'https://disneyworld.disney.go.com/resorts/', '2026-11-28'),
  ('wdw-animal-kingdom-jambo', 'animal_kingdom', 'disney', 'https://disneyworld.disney.go.com/resorts/', '2026-11-28'),
  ('wdw-animal-kingdom-kidani', 'animal_kingdom', 'disney', 'https://disneyworld.disney.go.com/resorts/', '2026-11-28'),
  ('wdw-coronado-springs', 'animal_kingdom', 'disney', 'https://disneyworld.disney.go.com/resorts/', '2026-11-28'),
  ('wdw-old-key-west', 'disney_springs', 'disney', 'https://disneyworld.disney.go.com/resorts/', '2026-11-28'),
  ('wdw-port-orleans-french-quarter', 'disney_springs', 'disney', 'https://disneyworld.disney.go.com/resorts/', '2026-11-28'),
  ('wdw-port-orleans-riverside', 'disney_springs', 'disney', 'https://disneyworld.disney.go.com/resorts/', '2026-11-28'),
  ('wdw-saratoga-springs', 'disney_springs', 'disney', 'https://disneyworld.disney.go.com/resorts/', '2026-11-28'),
  ('wdw-pop-century', 'espn', 'disney', 'https://disneyworld.disney.go.com/resorts/', '2026-11-28'),
  ('wdw-art-of-animation', 'espn', 'disney', 'https://disneyworld.disney.go.com/resorts/', '2026-11-28');
--> statement-breakpoint

-- The ways each resort reaches a park without the bus, from Disney's and
-- Universal's own pages, read Nov 28, 2026. transfers 1 is the monorail to
-- Epcot through the Transportation and Ticket Center. Lakeshore Lodge opens
-- July 1, 2027; its boat is what Disney's announcement says. Left out as not
-- on an owner's page: the walks from Saratoga Springs and Old Key West to
-- Disney Springs and from Beach Club and Yacht Club to Hollywood Studios
-- (one fan page, 2015), the Skyliner from the BoardWalk and Beach Club area
-- (Disney lists its station as a stroll away, not as theirs), and Cabana
-- Bay's walk to CityWalk. No Universal hotel walks into a park but Volcano
-- Bay and Epic Universe: the others walk to CityWalk, then the gates.
INSERT INTO resort_transport (resort_id, mode, place, transfers, source, source_url, observed_on) VALUES
  ('wdw-grand-floridian', 'monorail', 'magic_kingdom', 0, 'disney', 'https://disneyworld.disney.go.com/resorts/grand-floridian-resort-and-spa/', '2026-11-28'),
  ('wdw-grand-floridian', 'monorail', 'epcot', 1, 'disney', 'https://disneyworld.disney.go.com/resorts/grand-floridian-resort-and-spa/', '2026-11-28'),
  ('wdw-grand-floridian', 'boat', 'magic_kingdom', 0, 'disney', 'https://disneyworld.disney.go.com/resorts/grand-floridian-resort-and-spa/', '2026-11-28'),
  ('wdw-grand-floridian', 'walk', 'magic_kingdom', 0, 'disney', 'https://disneyworld.disney.go.com/resorts/grand-floridian-resort-and-spa/', '2026-11-28'),
  ('wdw-grand-floridian-villas', 'monorail', 'magic_kingdom', 0, 'disney', 'https://disneyworld.disney.go.com/resorts/villas-at-grand-floridian-resort-and-spa/', '2026-11-28'),
  ('wdw-grand-floridian-villas', 'boat', 'magic_kingdom', 0, 'disney', 'https://disneyworld.disney.go.com/resorts/villas-at-grand-floridian-resort-and-spa/', '2026-11-28'),
  ('wdw-grand-floridian-villas', 'walk', 'magic_kingdom', 0, 'disney', 'https://disneyworld.disney.go.com/resorts/villas-at-grand-floridian-resort-and-spa/', '2026-11-28'),
  ('wdw-polynesian-village', 'monorail', 'magic_kingdom', 0, 'disney', 'https://disneyworld.disney.go.com/resorts/polynesian-resort/', '2026-11-28'),
  ('wdw-polynesian-village', 'monorail', 'epcot', 1, 'disney', 'https://disneyworld.disney.go.com/resorts/polynesian-resort/', '2026-11-28'),
  ('wdw-polynesian-village', 'boat', 'magic_kingdom', 0, 'disney', 'https://disneyworld.disney.go.com/guest-services/water-transportation/', '2026-11-28'),
  ('wdw-polynesian-villas', 'monorail', 'magic_kingdom', 0, 'disney', 'https://disneyworld.disney.go.com/guest-services/resort-transportation/', '2026-11-28'),
  ('wdw-polynesian-villas', 'boat', 'magic_kingdom', 0, 'disney', 'https://disneyworld.disney.go.com/guest-services/water-transportation/', '2026-11-28'),
  ('wdw-contemporary', 'monorail', 'magic_kingdom', 0, 'disney', 'https://disneyworld.disney.go.com/resorts/contemporary-resort/', '2026-11-28'),
  ('wdw-contemporary', 'walk', 'magic_kingdom', 0, 'disney', 'https://disneyworld.disney.go.com/resorts/contemporary-resort/', '2026-11-28'),
  ('wdw-bay-lake-tower', 'monorail', 'magic_kingdom', 0, 'disney', 'https://disneyworld.disney.go.com/resorts/bay-lake-tower-at-contemporary/', '2026-11-28'),
  ('wdw-bay-lake-tower', 'monorail', 'epcot', 1, 'disney', 'https://disneyworld.disney.go.com/resorts/bay-lake-tower-at-contemporary/', '2026-11-28'),
  ('wdw-bay-lake-tower', 'walk', 'magic_kingdom', 0, 'disney', 'https://disneyworld.disney.go.com/resorts/bay-lake-tower-at-contemporary/', '2026-11-28'),
  ('wdw-wilderness-lodge', 'boat', 'magic_kingdom', 0, 'disney', 'https://disneyworld.disney.go.com/guest-services/water-transportation/', '2026-11-28'),
  ('wdw-boulder-ridge-villas', 'boat', 'magic_kingdom', 0, 'disney', 'https://disneyworld.disney.go.com/guest-services/water-transportation/', '2026-11-28'),
  ('wdw-copper-creek-villas', 'boat', 'magic_kingdom', 0, 'disney', 'https://disneyworld.disney.go.com/guest-services/water-transportation/', '2026-11-28'),
  ('wdw-fort-wilderness-campsites', 'boat', 'magic_kingdom', 0, 'disney', 'https://disneyworld.disney.go.com/guest-services/water-transportation/', '2026-11-28'),
  ('wdw-fort-wilderness-cabins', 'boat', 'magic_kingdom', 0, 'disney', 'https://disneyworld.disney.go.com/guest-services/water-transportation/', '2026-11-28'),
  ('wdw-lakeshore-lodge', 'boat', 'magic_kingdom', 0, 'disney', 'https://disneyexperiences.com/dse-press/?p=4720', '2026-11-28'),
  ('wdw-pop-century', 'skyliner', 'epcot', 0, 'disney', 'https://disneyworld.disney.go.com/guest-services/resort-transportation/', '2026-11-28'),
  ('wdw-art-of-animation', 'skyliner', 'epcot', 0, 'disney', 'https://disneyworld.disney.go.com/guest-services/resort-transportation/', '2026-11-28'),
  ('wdw-caribbean-beach', 'skyliner', 'epcot', 0, 'disney', 'https://disneyworld.disney.go.com/guest-services/resort-transportation/', '2026-11-28'),
  ('wdw-riviera', 'skyliner', 'epcot', 0, 'disney', 'https://disneyworld.disney.go.com/guest-services/resort-transportation/', '2026-11-28'),
  ('wdw-pop-century', 'skyliner', 'hollywood_studios', 0, 'disney', 'https://disneyworld.disney.go.com/guest-services/resort-transportation/', '2026-11-28'),
  ('wdw-art-of-animation', 'skyliner', 'hollywood_studios', 0, 'disney', 'https://disneyworld.disney.go.com/guest-services/resort-transportation/', '2026-11-28'),
  ('wdw-caribbean-beach', 'skyliner', 'hollywood_studios', 0, 'disney', 'https://disneyworld.disney.go.com/guest-services/resort-transportation/', '2026-11-28'),
  ('wdw-riviera', 'skyliner', 'hollywood_studios', 0, 'disney', 'https://disneyworld.disney.go.com/guest-services/resort-transportation/', '2026-11-28'),
  ('wdw-boardwalk-inn', 'walk', 'epcot', 0, 'disney', 'https://disneyworld.disney.go.com/resorts/boardwalk-inn/', '2026-11-28'),
  ('wdw-boardwalk-villas', 'walk', 'epcot', 0, 'disney', 'https://disneyworld.disney.go.com/resorts/boardwalk-villas/', '2026-11-28'),
  ('wdw-boardwalk-inn', 'boat', 'epcot', 0, 'disney', 'https://disneyworld.disney.go.com/guest-services/water-transportation/', '2026-11-28'),
  ('wdw-boardwalk-villas', 'boat', 'epcot', 0, 'disney', 'https://disneyworld.disney.go.com/guest-services/water-transportation/', '2026-11-28'),
  ('wdw-boardwalk-inn', 'walk', 'hollywood_studios', 0, 'disney', 'https://disneyworld.disney.go.com/resorts/boardwalk-inn/', '2026-11-28'),
  ('wdw-boardwalk-villas', 'walk', 'hollywood_studios', 0, 'disney', 'https://disneyworld.disney.go.com/resorts/boardwalk-villas/', '2026-11-28'),
  ('wdw-boardwalk-inn', 'boat', 'hollywood_studios', 0, 'disney', 'https://disneyworld.disney.go.com/guest-services/water-transportation/', '2026-11-28'),
  ('wdw-boardwalk-villas', 'boat', 'hollywood_studios', 0, 'disney', 'https://disneyworld.disney.go.com/guest-services/water-transportation/', '2026-11-28'),
  ('wdw-beach-club', 'walk', 'epcot', 0, 'disney', 'https://disneyworld.disney.go.com/resorts/beach-club-resort/', '2026-11-28'),
  ('wdw-beach-club-villas', 'walk', 'epcot', 0, 'disney', 'https://disneyworld.disney.go.com/resorts/beach-club-villas/', '2026-11-28'),
  ('wdw-yacht-club', 'walk', 'epcot', 0, 'disney', 'https://disneyworld.disney.go.com/resorts/yacht-club-resort/', '2026-11-28'),
  ('wdw-beach-club', 'boat', 'hollywood_studios', 0, 'disney', 'https://disneyworld.disney.go.com/resorts/beach-club-resort/', '2026-11-28'),
  ('wdw-beach-club-villas', 'boat', 'hollywood_studios', 0, 'disney', 'https://disneyworld.disney.go.com/resorts/beach-club-villas/', '2026-11-28'),
  ('wdw-yacht-club', 'boat', 'hollywood_studios', 0, 'disney', 'https://disneyworld.disney.go.com/resorts/yacht-club-resort/', '2026-11-28'),
  ('wdw-beach-club', 'boat', 'epcot', 0, 'disney', 'https://disneyworld.disney.go.com/guest-services/water-transportation/', '2026-11-28'),
  ('wdw-beach-club-villas', 'boat', 'epcot', 0, 'disney', 'https://disneyworld.disney.go.com/guest-services/water-transportation/', '2026-11-28'),
  ('wdw-yacht-club', 'boat', 'epcot', 0, 'disney', 'https://disneyworld.disney.go.com/guest-services/water-transportation/', '2026-11-28'),
  ('wdw-old-key-west', 'boat', 'disney_springs', 0, 'disney', 'https://disneyworld.disney.go.com/guest-services/water-transportation/', '2026-11-28'),
  ('wdw-port-orleans-french-quarter', 'boat', 'disney_springs', 0, 'disney', 'https://disneyworld.disney.go.com/guest-services/water-transportation/', '2026-11-28'),
  ('wdw-port-orleans-riverside', 'boat', 'disney_springs', 0, 'disney', 'https://disneyworld.disney.go.com/guest-services/water-transportation/', '2026-11-28'),
  ('wdw-saratoga-springs', 'boat', 'disney_springs', 0, 'disney', 'https://disneyworld.disney.go.com/guest-services/water-transportation/', '2026-11-28'),
  ('uor-portofino-bay', 'boat', 'citywalk', 0, 'universal', 'https://blog.discoveruniversal.com/guides-and-tips/complete-guide-to-getting-around-at-universal-orlando-resort/', '2026-11-28'),
  ('uor-hard-rock', 'boat', 'citywalk', 0, 'universal', 'https://blog.discoveruniversal.com/guides-and-tips/complete-guide-to-getting-around-at-universal-orlando-resort/', '2026-11-28'),
  ('uor-royal-pacific', 'boat', 'citywalk', 0, 'universal', 'https://blog.discoveruniversal.com/guides-and-tips/complete-guide-to-getting-around-at-universal-orlando-resort/', '2026-11-28'),
  ('uor-sapphire-falls', 'boat', 'citywalk', 0, 'universal', 'https://blog.discoveruniversal.com/guides-and-tips/complete-guide-to-getting-around-at-universal-orlando-resort/', '2026-11-28'),
  ('uor-portofino-bay', 'walk', 'citywalk', 0, 'universal', 'https://blog.discoveruniversal.com/guides-and-tips/complete-guide-to-getting-around-at-universal-orlando-resort/', '2026-11-28'),
  ('uor-hard-rock', 'walk', 'citywalk', 0, 'universal', 'https://blog.discoveruniversal.com/guides-and-tips/complete-guide-to-getting-around-at-universal-orlando-resort/', '2026-11-28'),
  ('uor-royal-pacific', 'walk', 'citywalk', 0, 'universal', 'https://blog.discoveruniversal.com/guides-and-tips/complete-guide-to-getting-around-at-universal-orlando-resort/', '2026-11-28'),
  ('uor-sapphire-falls', 'walk', 'citywalk', 0, 'universal', 'https://blog.discoveruniversal.com/guides-and-tips/complete-guide-to-getting-around-at-universal-orlando-resort/', '2026-11-28'),
  ('uor-sapphire-falls', 'walk', 'volcano_bay', 0, 'universal', 'https://blog.discoveruniversal.com/hotels/hotel-transportation-to-the-parks/', '2026-11-28'),
  ('uor-cabana-bay', 'walk', 'volcano_bay', 0, 'universal', 'https://blog.discoveruniversal.com/guides-and-tips/complete-guide-to-getting-around-at-universal-orlando-resort/', '2026-11-28'),
  ('uor-aventura', 'walk', 'volcano_bay', 0, 'universal', 'https://blog.discoveruniversal.com/guides-and-tips/complete-guide-to-getting-around-at-universal-orlando-resort/', '2026-11-28'),
  ('uor-helios-grand', 'walk', 'epic_universe', 0, 'universal', 'https://blog.discoveruniversal.com/guides-and-tips/complete-guide-to-getting-around-at-universal-orlando-resort/', '2026-11-28'),
  ('uor-stella-nova', 'walk', 'epic_universe', 0, 'universal', 'https://blog.discoveruniversal.com/guides-and-tips/complete-guide-to-getting-around-at-universal-orlando-resort/', '2026-11-28'),
  ('uor-terra-luna', 'walk', 'epic_universe', 0, 'universal', 'https://blog.discoveruniversal.com/guides-and-tips/complete-guide-to-getting-around-at-universal-orlando-resort/', '2026-11-28');
