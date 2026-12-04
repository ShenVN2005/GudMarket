import React, { useState } from 'react';
import { SearchableLocationSelect } from './SearchableLocationSelect';
import { apiClient } from '../api/client';
import { X, Play, Star, Upload } from 'lucide-react';
import { Modal } from './ui/Modal';
import { CloseButton } from './ui/CloseButton';
import { isVideoUrl, countMedia } from '../utils/media';

const MAX_MEDIA_ITEMS = 10;
const MAX_FILE_BYTES = 50 * 1024 * 1024;

interface CreateListingModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (data: {
    title: string;
    description: string;
    price: number;
    location: string;
    category: string;
    condition: string;
    imageUrls: string[];
  }) => void;
}

export const CreateListingModal: React.FC<CreateListingModalProps> = ({
  isOpen,
  onClose,
  onSubmit,
}) => {
  const [title, setTitle] = useState('');
  const [price, setPrice] = useState('');
  const [location, setLocation] = useState('Hà Nội');
  const [category, setCategory] = useState('tech');
  const [condition, setCondition] = useState('good');
  const [description, setDescription] = useState('');
  const [uploadedImages, setUploadedImages] = useState<string[]>([]);
  const [imageUrl, setImageUrl] = useState('');
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const remainingSlots = MAX_MEDIA_ITEMS - uploadedImages.length;
    if (remainingSlots <= 0) {
      setError(`Tối đa ${MAX_MEDIA_ITEMS} ảnh và video cho mỗi tin đăng`);
      e.target.value = '';
      return;
    }

    const selectedFiles = Array.from(files);
    if (selectedFiles.length > remainingSlots) {
      setError(`Chỉ có thể thêm tối đa ${remainingSlots} tệp nữa (giới hạn ${MAX_MEDIA_ITEMS} ảnh/video)`);
      e.target.value = '';
      return;
    }

    const oversized = selectedFiles.find((f) => f.size > MAX_FILE_BYTES);
    if (oversized) {
      setError(`Tệp "${oversized.name}" vượt quá giới hạn 50MB`);
      e.target.value = '';
      return;
    }

    setIsUploading(true);
    setError(null);
    try {
      for (const file of selectedFiles) {
        const res = await apiClient.uploadFile(file, 'products');
        if (res?.url) {
          setUploadedImages((prev) => [...prev, res.url]);
        }
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Tải tệp lên thất bại');
    } finally {
      setIsUploading(false);
      e.target.value = '';
    }
  };

  const handleAddImageUrl = () => {
    const trimmed = imageUrl.trim();
    if (!trimmed) return;
    if (uploadedImages.length >= MAX_MEDIA_ITEMS) {
      setError(`Tối đa ${MAX_MEDIA_ITEMS} ảnh và video cho mỗi tin đăng`);
      return;
    }
    setError(null);
    setUploadedImages((prev) => [...prev, trimmed]);
    setImageUrl('');
  };

  const handleRemoveImage = (index: number) => {
    setUploadedImages((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSetCover = (index: number) => {
    setUploadedImages((prev) => {
      if (index <= 0 || index >= prev.length) return prev;
      const target = prev[index];
      return [target, ...prev.filter((_, i) => i !== index)];
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const numPrice = Number(price.replace(/\D/g, ''));
    if (!title.trim()) {
      setError('Vui lòng nhập tên món đồ');
      return;
    }
    if (numPrice < 2000) {
      setError('Giá bán tối thiểu từ 2.000 đ');
      return;
    }
    if (!description.trim()) {
      setError('Vui lòng nhập mô tả tình trạng sản phẩm');
      return;
    }

    const finalMedia = [...uploadedImages];
    if (imageUrl.trim() && finalMedia.length < MAX_MEDIA_ITEMS) {
      finalMedia.push(imageUrl.trim());
    }

    if (finalMedia.length === 0) {
      setError('Vui lòng tải lên ít nhất 1 ảnh hoặc video sản phẩm');
      return;
    }

    if (isVideoUrl(finalMedia[0])) {
      const firstImgIdx = finalMedia.findIndex((u) => !isVideoUrl(u));
      if (firstImgIdx > 0) {
        const [img] = finalMedia.splice(firstImgIdx, 1);
        finalMedia.unshift(img);
      }
    }

    onSubmit({
      title: title.trim(),
      description: description.trim(),
      price: numPrice,
      location,
      category,
      condition,
      imageUrls: finalMedia,
    });

    setTitle('');
    setPrice('');
    setDescription('');
    setUploadedImages([]);
    setImageUrl('');
    setError(null);
    onClose();
  };

  const mediaCounts = countMedia(uploadedImages);
  const firstImageIndex = uploadedImages.findIndex((u) => !isVideoUrl(u));

  return (
    <Modal onClose={onClose} label="Đăng bán đồ cũ" scrollable={false} panelClassName="sm:max-w-lg flex flex-col">
        <div className="flex items-center justify-between px-5 h-14 border-b border-zinc-100 flex-shrink-0">
          <h2 className="font-semibold text-sm text-zinc-900">Đăng bán đồ cũ mới</h2>
          <CloseButton onClick={onClose} />
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto flex-1">
          {error && (
            <div className="p-3 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200/60 rounded-xl">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-zinc-700 mb-1">Tên món đồ cần bán *</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ví dụ: Bàn làm việc gỗ thông 1m2, Máy xay sinh tố Philips..."
              className="w-full h-10 bg-zinc-50 border border-zinc-200 rounded-xl px-3 text-sm focus:bg-white focus:border-zinc-900 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Giá bán mong muốn (đ) *</label>
              <input
                type="text"
                required
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                placeholder="Ví dụ: 350000"
                className="w-full h-10 bg-zinc-50 border border-zinc-200 rounded-xl px-3 text-sm tabular-nums focus:bg-white focus:border-zinc-900 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Khu vực *</label>
              <SearchableLocationSelect
                value={location}
                onChange={setLocation}
                placeholder="Chọn hoặc tìm tỉnh/thành..."
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Danh mục *</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full h-10 bg-zinc-50 border border-zinc-200 rounded-xl px-3 text-sm focus:bg-white focus:border-zinc-900 focus:outline-none cursor-pointer"
              >
                <option value="tech">Đồ điện tử & Công nghệ</option>
                <option value="furniture">Nội thất & Bàn ghế</option>
                <option value="kitchen">Đồ gia dụng & Nhà bếp</option>
                <option value="fashion">Thời trang & Phụ kiện</option>
                <option value="camera">Máy ảnh & Sưu tầm</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Tình trạng *</label>
              <select
                value={condition}
                onChange={(e) => setCondition(e.target.value)}
                className="w-full h-10 bg-zinc-50 border border-zinc-200 rounded-xl px-3 text-sm focus:bg-white focus:border-zinc-900 focus:outline-none cursor-pointer"
              >
                <option value="like_new">Còn như mới (95% – 99%)</option>
                <option value="good">Đang dùng tốt, trầy nhẹ</option>
              </select>
            </div>
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
              <label className="block text-xs font-semibold text-zinc-900">
                Hình ảnh &amp; Video sản phẩm *{' '}
                <span className="font-normal text-zinc-500">(Tối đa {MAX_MEDIA_ITEMS} tệp, mỗi tệp &le; 50MB)</span>
              </label>
              {mediaCounts.total > 0 && (
                <span className="text-[11px] font-medium text-emerald-700 tabular-nums">
                  Đã chọn {mediaCounts.images} ảnh, {mediaCounts.videos} video ({mediaCounts.total}/{MAX_MEDIA_ITEMS})
                </span>
              )}
            </div>

            {/* Upload Button & Direct URL Input */}
            <div className="space-y-2">
              <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                <label className="inline-flex items-center justify-center gap-2 h-10 px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-medium cursor-pointer transition-colors shadow-xs flex-shrink-0">
                  <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{isUploading ? 'Đang tải lên...' : 'Chọn ảnh / video'}</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm"
                    multiple
                    disabled={isUploading || uploadedImages.length >= MAX_MEDIA_ITEMS}
                    onChange={handleFileChange}
                    className="hidden"
                  />
                </label>
                <span className="text-xs text-zinc-400">hoặc</span>
                <input
                  type="url"
                  value={imageUrl}
                  onChange={(e) => setImageUrl(e.target.value)}
                  placeholder="Dán link ảnh hoặc video (https://...)"
                  className="flex-1 min-w-[140px] h-10 bg-zinc-50 border border-zinc-200 rounded-xl px-3 text-xs focus:bg-white focus:border-zinc-900 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleAddImageUrl}
                  disabled={!imageUrl.trim() || uploadedImages.length >= MAX_MEDIA_ITEMS}
                  className="h-10 px-3 bg-zinc-100 hover:bg-zinc-200 text-zinc-800 rounded-xl text-xs font-medium disabled:opacity-50 transition-colors cursor-pointer"
                >
                  Thêm
                </button>
              </div>

              {/* Thumbnails preview */}
              {uploadedImages.length > 0 && (
                <div className="flex flex-wrap gap-2.5 pt-1">
                  {uploadedImages.map((url, idx) => {
                    const isVideo = isVideoUrl(url);
                    const isCover = !isVideo && (idx === firstImageIndex || (firstImageIndex === -1 && idx === 0));
                    return (
                      <div key={`${url}-${idx}`} className="relative w-20 h-20 rounded-lg overflow-hidden border border-zinc-200 group bg-zinc-100">
                        {isVideo ? (
                          <video
                            src={url}
                            muted
                            playsInline
                            preload="metadata"
                            className="w-full h-full object-cover bg-black"
                          />
                        ) : (
                          <img src={url} alt={`Ảnh ${idx + 1}`} className="w-full h-full object-cover" />
                        )}

                        {isVideo && (
                          <span className="absolute bottom-1 left-1 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-black/75 text-white text-[10px] font-medium">
                            <Play className="w-2.5 h-2.5 fill-current" aria-hidden="true" />
                            <span>Video</span>
                          </span>
                        )}

                        {isCover && (
                          <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-emerald-700 text-white text-[10px] font-semibold">
                            Ảnh bìa
                          </span>
                        )}

                        {!isVideo && !isCover && (
                          <button
                            type="button"
                            onClick={() => handleSetCover(idx)}
                            title="Đặt làm ảnh bìa"
                            aria-label={`Đặt ảnh ${idx + 1} làm ảnh bìa`}
                            className="absolute bottom-1 left-1 w-6 h-6 bg-black/65 hover:bg-emerald-700 text-white rounded-md flex items-center justify-center cursor-pointer transition-colors"
                          >
                            <Star className="w-3 h-3" aria-hidden="true" />
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => handleRemoveImage(idx)}
                          className="absolute top-0.5 right-0.5 w-6 h-6 bg-black/70 hover:bg-rose-600 text-white rounded-full flex items-center justify-center cursor-pointer transition-colors"
                          title={isVideo ? 'Xóa video' : 'Xóa ảnh'}
                          aria-label={`Xóa ${isVideo ? 'video' : 'ảnh'} ${idx + 1}`}
                        >
                          <X className="w-3.5 h-3.5" strokeWidth={2.5} aria-hidden="true" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-700 mb-1">Mô tả chi tiết tình trạng đồ *</label>
            <textarea
              required
              rows={4}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Nêu rõ tình trạng (mới bao nhiêu %, có vết xước không, mua từ khi nào, phụ kiện đi kèm)..."
              className="w-full bg-zinc-50 border border-zinc-200 rounded-xl p-3 text-sm focus:bg-white focus:border-zinc-900 focus:outline-none"
            />
          </div>

          <div className="rounded-xl bg-zinc-50 border border-zinc-200/80 p-3 text-xs text-zinc-600">
            <span className="font-semibold text-zinc-900">Cam kết người bán:</span> Sau khi khách nhận hàng, người mua có 48 giờ kiểm tra. Tiền sẽ được GudMarket chuyển thẳng vào ví của bạn khi người mua hài lòng hoặc sau 48h.
          </div>

          <div className="pt-2 flex justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-4 text-xs font-medium text-zinc-700 bg-white border border-zinc-200 hover:bg-zinc-100 rounded-xl cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              className="h-10 px-5 text-xs font-medium text-white bg-zinc-900 hover:bg-zinc-800 rounded-xl shadow-xs cursor-pointer"
            >
              Đăng tin ngay
            </button>
          </div>
        </form>
    </Modal>
  );
};
