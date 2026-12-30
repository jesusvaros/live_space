import React, { useCallback, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { isNativeMediaAvailable, pickMomentMedia } from '../../media';
import { UPLOAD_PATH, openUploadPicker, registerUploadOpener, stashUploadLaunch } from './uploadLaunch';

// Mounted once inside the router. Cancelling the gallery leaves the user
// where they were; picking something opens the upload screen with it.
const UploadLauncher: React.FC = () => {
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const open = () => {
      if (!isNativeMediaAvailable()) {
        inputRef.current?.click();
        return;
      }
      // In the app the plugin's picker hands over native paths, so videos
      // are compressed on the device (see Upload).
      pickMomentMedia()
        .then(picked => {
          if (picked.length === 0) return;
          stashUploadLaunch({ picked });
          navigate(UPLOAD_PATH);
        })
        .catch(error => {
          console.warn('[upload] native picker failed', error);
          navigate(UPLOAD_PATH);
        });
    };
    registerUploadOpener(open);
    return () => registerUploadOpener(null);
  }, [navigate]);

  const onFiles = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (files.length === 0) return;
    stashUploadLaunch({ files });
    navigate(UPLOAD_PATH);
  };

  return (
    <input
      ref={inputRef}
      type="file"
      accept="image/*,video/*"
      multiple
      onChange={onFiles}
      className="hidden"
      data-testid="upload-launcher-input"
      aria-hidden
      tabIndex={-1}
    />
  );
};

/** For a «Subir» button with no concert: the gallery first, then the screen. */
export const useStartUpload = () => {
  const navigate = useNavigate();
  return useCallback(() => {
    if (!openUploadPicker()) navigate(UPLOAD_PATH);
  }, [navigate]);
};

export default UploadLauncher;
