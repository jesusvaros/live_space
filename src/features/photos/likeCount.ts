/**
 * Like count to show for a post: the count as it was loaded, moved by what
 * this person changed since (liking it adds one, unliking removes one).
 *
 * `likedWhenLoaded` is whether the loaded count already included this
 * person's ♥. It comes from the server with the count itself (liked_by_me in
 * v_post_cards, the concert's own read), never from "what the screen saw
 * first": the reel and the viewer open the same moment at different times and
 * must still show the same number.
 */
export const likesShown = (loaded: number, likedWhenLoaded: boolean, likedNow: boolean) =>
  Math.max(0, loaded + (likedNow ? 1 : 0) - (likedWhenLoaded ? 1 : 0));
