export type DiscoverTabKey = 'all' | 'artists' | 'venues' | 'events' | 'people';

export type DiscoverArtist = {
  id: string;
  subject_id: string;
  name: string;
  avatar_url: string | null;
  city: string | null;
  genres: string[];
  recent_posters?: string[];
  is_verified?: boolean | null;
};

export type DiscoverVenue = {
  id: string;
  subject_id: string;
  name: string;
  city: string;
  address: string | null;
  photos: string[];
  cover_image_url?: string | null;
  venue_type: string | null;
  capacity: number | null;
  recent_posters?: string[];
  is_verified?: boolean | null;
};

export type SuggestedSection<T> = {
  key: string;
  title: string;
  items: T[];
};

export type StyleShelf = {
  style: string;
  items: DiscoverArtist[];
};

export type SuggestedArtists = {
  sections: SuggestedSection<DiscoverArtist>[];
  styles: StyleShelf[];
};
