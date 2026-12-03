"use client";

import { useState } from "react";
import { Button } from "@mui/material";
import PhotoLibraryOutlined from "@mui/icons-material/PhotoLibraryOutlined";
import { PhotoGalleryDialog } from "./IssuePhoto";

export function CollectedItemPhotosButton({ photos, itemName }: { photos: string[]; itemName: string }) {
  const [opened, setOpened] = useState<string[] | null>(null);
  if (!photos.length) return null;
  return <>
    <Button startIcon={<PhotoLibraryOutlined />} onClick={() => setOpened(photos)} aria-haspopup="dialog"
      sx={{ alignSelf: "flex-start", minHeight: 44 }}>
      Voir les photos ({photos.length})
    </Button>
    {opened && <PhotoGalleryDialog title="Photos de l’objet" count={opened.length} sourceAt={index => opened[index]}
      altAt={index => `${itemName} · photo ${index + 1}`} onClose={() => setOpened(null)} />}
  </>;
}
