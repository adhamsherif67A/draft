Draft is free software: you can redistribute it and/or modify it under
the terms of the GNU General Public License as published by the Free Software
Foundation, either version 3 of the License, or (at your option) any later version.

Bundled third-party components:
- openscad-wasm (app/vendor/openscad) - GPL-2.0 - compiles OpenSCAD source into a mesh
- onnxruntime-web (app/vendor/ortweb) - MIT - runs the on-device models
- @huggingface/tokenizers (app/vendor/ortweb) - Apache-2.0 - tokenizer for the models
- three.js (app/vendor) - MIT
- transformers.js and whisper (app/vendor) - Apache-2.0
- tesseract.js (app/vendor/tess) - Apache-2.0

Model weights are downloaded at run time and are not part of this repository.
- fflate (app/vendor/import) - MIT - unzips .docx and .pptx in the page
- pdf.js (app/vendor/import) - Apache-2.0 - reads the text layer of a PDF
