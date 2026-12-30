import { beforeEach, describe, expect, it } from 'vitest';
import { momentStill, sizedImage } from './imageSize';

const CLOUD = 'https://res.cloudinary.com/demo/image/upload/';

describe('sizedImage', () => {
  it('asks Cloudinary for the first width that covers the tile', () => {
    expect(sizedImage(`${CLOUD}v17/live-space/a.jpg`, 230)).toBe(`${CLOUD}w_240,c_limit,q_auto,f_auto/v17/live-space/a.jpg`);
    expect(sizedImage(`${CLOUD}v17/live-space/a.jpg`, 80)).toBe(`${CLOUD}w_160,c_limit,q_auto,f_auto/v17/live-space/a.jpg`);
    expect(sizedImage(`${CLOUD}v17/live-space/a.jpg`, 5000)).toBe(`${CLOUD}w_1600,c_limit,q_auto,f_auto/v17/live-space/a.jpg`);
  });

  it('replaces the transformation a stored thumbnail already has', () => {
    expect(sizedImage(`${CLOUD}w_640,h_720,c_limit,q_auto,f_auto/v17/live-space/a.jpg`, 230))
      .toBe(`${CLOUD}w_240,c_limit,q_auto,f_auto/v17/live-space/a.jpg`);
  });

  it('never takes a folder for a transformation', () => {
    expect(sizedImage(`${CLOUD}my_folder/a.jpg`, 230)).toBe(`${CLOUD}w_240,c_limit,q_auto,f_auto/my_folder/a.jpg`);
    expect(sizedImage(`${CLOUD}a.jpg`, 230)).toBe(`${CLOUD}w_240,c_limit,q_auto,f_auto/a.jpg`);
  });

  it('asks Deezer for one of its sizes, never a bigger one than stored', () => {
    const base = 'https://cdn-images.dzcdn.net/images/artist/dd6314a3369b8b59ed5e98658761a2b8/';
    expect(sizedImage(`${base}1000x1000-000000-80-0-0.jpg`, 152)).toBe(`${base}250x250-000000-80-0-0.jpg`);
    expect(sizedImage(`${base}1000x1000-000000-80-0-0.jpg`, 600)).toBe(`${base}1000x1000-000000-80-0-0.jpg`);
    expect(sizedImage(`${base}250x250-000000-80-0-0.jpg`, 600)).toBe(`${base}250x250-000000-80-0-0.jpg`);
  });

  it('leaves every other host alone', () => {
    const r2 = 'https://pub-x.r2.dev/t/2026/11/abc.jpg';
    expect(sizedImage(r2, 100)).toBe(r2);
    expect(sizedImage('https://lh3.googleusercontent.com/a/x=s96-c', 100)).toBe('https://lh3.googleusercontent.com/a/x=s96-c');
  });
});

describe('momentStill', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
  });

  it('uses the photo itself, resized', () => {
    expect(momentStill({ media_type: 'image', media_url: `${CLOUD}v1/a.jpg`, thumbnail_url: `${CLOUD}w_640,h_720,c_limit,q_auto,f_auto/v1/a.jpg` }, 115))
      .toBe(`${CLOUD}w_240,c_limit,q_auto,f_auto/v1/a.jpg`);
  });

  it('uses the poster of a video and nothing when it has none', () => {
    expect(momentStill({ media_type: 'video', media_url: 'https://x/v.mp4', thumbnail_url: 'https://x/t.jpg' }, 115)).toBe('https://x/t.jpg');
    expect(momentStill({ media_type: 'video', media_url: 'https://x/v.mp4', thumbnail_url: null }, 115)).toBeNull();
  });

  it('prefers the stored thumbnail of a photo whose host cannot resize', () => {
    expect(momentStill({ media_type: 'image', media_url: 'https://x/big.jpg', thumbnail_url: 'https://x/t.jpg' }, 115)).toBe('https://x/t.jpg');
    expect(momentStill({ media_type: 'image', media_url: 'https://x/big.jpg', thumbnail_url: null }, 115)).toBe('https://x/big.jpg');
    expect(momentStill({ media_type: 'image', media_url: '', thumbnail_url: 'https://x/t.jpg' }, 115)).toBe('https://x/t.jpg');
  });
});
