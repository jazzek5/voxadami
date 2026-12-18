// =====================================================
// VOX Adami — Generator kart graficznych PNG (1080×1350)
// =====================================================
(function () {
  function drawRoundedRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function wrapTextLines(ctx, text, maxWidth) {
    const words = text.split(/\s+/);
    const lines = [];
    let current = '';

    for (const word of words) {
      const test = current ? `${current} ${word}` : word;
      if (ctx.measureText(test).width <= maxWidth) {
        current = test;
      } else {
        if (current) lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
    return lines;
  }

  async function generateQuoteCardBlob({ quote, totalCount, dateFormatted, isLight }) {
    if (document.fonts && document.fonts.ready) {
      try {
        await document.fonts.ready;
      } catch {}
    }

    const W = 1080;
    const H = 1350;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    const meta = (window.VOX_TAG_META && window.VOX_TAG_META[quote.tag]) || {
      accent: isLight ? '#4f46e5' : '#818cf8',
      soft: isLight ? 'rgba(99, 102, 241, 0.12)' : 'rgba(129, 140, 248, 0.18)',
      border: isLight ? 'rgba(99, 102, 241, 0.32)' : 'rgba(129, 140, 248, 0.44)',
      glow: isLight ? 'rgba(99, 102, 241, 0.22)' : 'rgba(99, 102, 241, 0.36)'
    };

    // Base background gradient
    const bgGrad = ctx.createLinearGradient(0, 0, W, H);
    if (isLight) {
      bgGrad.addColorStop(0, '#f5f6fb');
      bgGrad.addColorStop(0.55, '#eef0f8');
      bgGrad.addColorStop(1, '#e6e9f5');
    } else {
      bgGrad.addColorStop(0, '#0b0e1a');
      bgGrad.addColorStop(0.52, '#0f1428');
      bgGrad.addColorStop(1, '#090c16');
    }
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // Top-right category glow
    const glow1 = ctx.createRadialGradient(W * 0.85, H * 0.16, 40, W * 0.85, H * 0.16, 620);
    glow1.addColorStop(0, meta.glow);
    glow1.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow1;
    ctx.fillRect(0, 0, W, H);

    // Bottom-left warm gold glow
    const glow2 = ctx.createRadialGradient(W * 0.16, H * 0.86, 30, W * 0.16, H * 0.86, 520);
    glow2.addColorStop(0, isLight ? 'rgba(201, 150, 59, 0.16)' : 'rgba(232, 199, 138, 0.14)');
    glow2.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow2;
    ctx.fillRect(0, 0, W, H);

    // Glass card panel
    const padX = 76;
    const padY = 92;
    const cardW = W - padX * 2;
    const cardH = H - padY * 2;

    ctx.save();
    drawRoundedRect(ctx, padX, padY, cardW, cardH, 48);
    ctx.fillStyle = isLight ? 'rgba(255, 255, 255, 0.86)' : 'rgba(255, 255, 255, 0.048)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = isLight ? 'rgba(15, 23, 42, 0.09)' : 'rgba(255, 255, 255, 0.11)';
    ctx.stroke();
    ctx.restore();

    // Header brand: VOX Adami •
    ctx.save();
    ctx.textBaseline = 'middle';
    const headerY = padY + 92;
    ctx.font = '600 34px "Playfair Display", Georgia, serif';
    ctx.fillStyle = isLight ? '#111827' : '#f5f6fa';
    const voxLabel = 'VOX';
    ctx.fillText(voxLabel, padX + 64, headerY);
    const voxW = ctx.measureText(voxLabel).width;

    ctx.font = 'italic 400 38px "Playfair Display", Georgia, serif';
    const adamiLabel = ' Adami';
    ctx.fillText(adamiLabel, padX + 64 + voxW + 2, headerY - 1);
    const adamiW = ctx.measureText(adamiLabel).width;

    ctx.fillStyle = isLight ? '#c9963b' : '#e8c78a';
    ctx.beginPath();
    ctx.arc(padX + 64 + voxW + adamiW + 18, headerY - 2, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Badge #X / N
    const badgeText = `#${quote.index + 1} / ${totalCount}`;
    ctx.font = '600 26px "Inter", sans-serif';
    const badgeW = ctx.measureText(badgeText).width + 44;
    const badgeH = 52;
    const badgeX = padX + cardW - 64 - badgeW;
    const badgeY = headerY - badgeH / 2;

    drawRoundedRect(ctx, badgeX, badgeY, badgeW, badgeH, 26);
    ctx.fillStyle = isLight ? 'rgba(99, 102, 241, 0.11)' : 'rgba(99, 102, 241, 0.24)';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = isLight ? 'rgba(99, 102, 241, 0.28)' : 'rgba(139, 124, 246, 0.44)';
    ctx.stroke();

    ctx.fillStyle = isLight ? '#4338ca' : '#e6e4ff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(badgeText, badgeX + badgeW / 2, headerY + 1);
    ctx.textAlign = 'left';

    // Top divider
    const divTopY = padY + 162;
    ctx.fillStyle = isLight ? 'rgba(15, 23, 42, 0.08)' : 'rgba(255, 255, 255, 0.09)';
    ctx.fillRect(padX + 64, divTopY, cardW - 128, 2);

    // Category pill centered
    const tagY = divTopY + 72;
    ctx.font = '600 24px "Inter", sans-serif';
    const tagW = ctx.measureText(quote.tag).width + 64;
    const tagH = 48;
    const tagX = (W - tagW) / 2;

    drawRoundedRect(ctx, tagX, tagY - tagH / 2, tagW, tagH, 24);
    ctx.fillStyle = meta.soft;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = meta.border;
    ctx.stroke();

    ctx.fillStyle = isLight ? '#1e293b' : meta.accent;
    ctx.beginPath();
    ctx.arc(tagX + 26, tagY, 6, 0, Math.PI * 2);
    ctx.fill();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(quote.tag, W / 2 + 8, tagY + 1);

    // Large decorative quote mark
    ctx.font = '600 130px "Playfair Display", Georgia, serif';
    ctx.fillStyle = meta.accent;
    ctx.globalAlpha = 0.85;
    ctx.fillText('“', W / 2, tagY + 115);
    ctx.globalAlpha = 1;

    // Quote text with dynamic font size to fit cleanly inside box
    const maxTextW = cardW - 148;
    const textAreaTop = tagY + 148;
    const textAreaBottom = padY + cardH - 190;
    const maxTextH = textAreaBottom - textAreaTop;

    const sizes = [60, 54, 48, 44, 40, 36, 32];
    let chosenSize = 32;
    let lines = [];
    let lineHeight = 46;

    for (const sz of sizes) {
      ctx.font = `400 ${sz}px "Playfair Display", Georgia, serif`;
      const wrapped = wrapTextLines(ctx, quote.text, maxTextW);
      const lh = Math.round(sz * 1.44);
      if (wrapped.length * lh <= maxTextH) {
        chosenSize = sz;
        lines = wrapped;
        lineHeight = lh;
        break;
      }
      chosenSize = sz;
      lines = wrapped;
      lineHeight = lh;
    }

    ctx.font = `400 ${chosenSize}px "Playfair Display", Georgia, serif`;
    ctx.fillStyle = isLight ? '#111827' : '#f5f6fa';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const blockH = lines.length * lineHeight;
    let startY = textAreaTop + (maxTextH - blockH) / 2 + lineHeight / 2;
    for (const line of lines) {
      ctx.fillText(line, W / 2, startY);
      startY += lineHeight;
    }

    // Bottom divider
    const divBotY = padY + cardH - 150;
    ctx.fillStyle = isLight ? 'rgba(15, 23, 42, 0.08)' : 'rgba(255, 255, 255, 0.09)';
    ctx.fillRect(padX + 64, divBotY, cardW - 128, 2);

    // Footer date & signature
    ctx.font = '500 25px "Inter", sans-serif';
    ctx.fillStyle = isLight ? '#475569' : '#a7b0cc';
    ctx.textAlign = 'center';
    ctx.fillText(dateFormatted || '', W / 2, divBotY + 56);

    ctx.font = '500 20px "Inter", sans-serif';
    ctx.fillStyle = isLight ? '#64748b' : '#7a84a8';
    ctx.fillText('HASŁO DNIA · VOX ADAMI', W / 2, divBotY + 98);

    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Nie udało się wygenerować obrazu PNG.'));
      }, 'image/png');
    });
  }

  async function shareOrDownloadQuoteCard(opts) {
    const blob = await generateQuoteCardBlob(opts);
    const filename = `vox-adami-haslo-${opts.quote.index + 1}.png`;
    const file = new File([blob], filename, { type: 'image/png' });

    if (navigator.canShare && navigator.canShare({ files: [file] }) && navigator.share) {
      try {
        await navigator.share({
          files: [file],
          title: 'VOX Adami',
          text: `Hasło dnia #${opts.quote.index + 1}`
        });
        return 'shared';
      } catch (err) {
        if (err && err.name === 'AbortError') return 'cancelled';
      }
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return 'downloaded';
  }

  window.VoxCardGenerator = {
    generateQuoteCardBlob,
    shareOrDownloadQuoteCard
  };
})();
