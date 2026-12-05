import { createResumableCsvPreview } from './resumableCsvPreview';
self.onmessage = (event:MessageEvent<{file:File}>) => {
 const file=event.data.file;
 void createResumableCsvPreview(file,file.name).then(preview=>self.postMessage({type:'complete',preview}),error=>self.postMessage({type:'error',message:error instanceof Error ? error.message : 'CSV preview failed.'}));
};
