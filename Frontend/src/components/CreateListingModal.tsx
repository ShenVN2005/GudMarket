import React, { useState } from 'react';
import { apiClient } from '../api/client';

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

    setIsUploading(true);
    setError(null);
    try {
      for (const file of Array.from(files)) {
        const res = await apiClient.uploadFile(file, 'products');
        if (res?.url) {
          setUploadedImages((prev) => [...prev, res.url]);
        }
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Tải ảnh lên thất bại');
    } finally {
      setIsUploading(false);
      e.target.value = '';
    }
  };

  const handleAddImageUrl = () => {
    if (imageUrl.trim()) {
      setUploadedImages((prev) => [...prev, imageUrl.trim()]);
      setImageUrl('');
    }
  };

  const handleRemoveImage = (index: number) => {
    setUploadedImages((prev) => prev.filter((_, i) => i !== index));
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

    const finalImages = [...uploadedImages];
    if (imageUrl.trim()) finalImages.push(imageUrl.trim());

    if (finalImages.length === 0) {
      setError('Vui lòng tải lên ít nhất 1 ảnh sản phẩm từ máy tính hoặc nhập đường dẫn ảnh');
      return;
    }

    onSubmit({
      title: title.trim(),
      description: description.trim(),
      price: numPrice,
      location,
      category,
      condition,
      imageUrls: finalImages,
    });

    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/45 backdrop-blur-xs">
      <div className="w-full max-w-lg bg-white rounded-2xl shadow-xl border border-zinc-200/80 overflow-hidden text-zinc-900 max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-5 h-14 border-b border-zinc-100 flex-shrink-0">
          <h2 className="font-semibold text-sm text-zinc-900">Đăng bán đồ cũ mới</h2>
          <button
            type="button"
            onClick={onClose}
            className="h-8 w-8 -mr-1 inline-flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 rounded-lg cursor-pointer"
          >
            ✕
          </button>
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
              <select
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                className="w-full h-10 bg-zinc-50 border border-zinc-200 rounded-xl px-3 text-sm focus:bg-white focus:border-zinc-900 focus:outline-none cursor-pointer"
              >
                <option value="Hà Nội">Hà Nội</option>
                <option value="TP. Hồ Chí Minh">TP. Hồ Chí Minh</option>
                <option value="Đà Nẵng">Đà Nẵng</option>
                <option value="Cần Thơ">Cần Thơ</option>
                <option value="Toàn quốc">Toàn quốc</option>
              </select>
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
            <label className="block text-xs font-semibold text-zinc-900 mb-1.5">
              Hình ảnh sản phẩm * <span className="font-normal text-zinc-500">(Tải lên từ máy hoặc dán URL)</span>
            </label>

            {/* Upload Button & Direct URL Input */}
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <label className="inline-flex items-center justify-center gap-2 h-10 px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-medium cursor-pointer transition-colors shadow-xs">
                  <svg width="15" height="15" fill="none" viewBox="0 0 24 24" strokeWidth="2.2" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" />
                  </svg>
                  <span>{isUploading ? 'Đang tải lên...' : 'Chọn ảnh từ máy tính'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    disabled={isUploading}
                    onChange={handleFileChange}
                    className="hidden"
                  />
                </label>
                <span className="text-xs text-zinc-400">hoặc</span>
                <input
                  type="url"
                  value={imageUrl}
                  onChange={(e) => setImageUrl(e.target.value)}
                  placeholder="Dán link ảnh (https://...)"
                  className="flex-1 h-10 bg-zinc-50 border border-zinc-200 rounded-xl px-3 text-xs focus:bg-white focus:border-zinc-900 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleAddImageUrl}
                  disabled={!imageUrl.trim()}
                  className="h-10 px-3 bg-zinc-100 hover:bg-zinc-200 text-zinc-800 rounded-xl text-xs font-medium disabled:opacity-50 transition-colors cursor-pointer"
                >
                  Thêm
                </button>
              </div>

              {/* Thumbnails preview */}
              {uploadedImages.length > 0 && (
                <div className="flex flex-wrap gap-2.5 pt-1">
                  {uploadedImages.map((url, idx) => (
                    <div key={idx} className="relative w-16 h-16 rounded-lg overflow-hidden border border-zinc-200 group bg-zinc-100">
                      <img src={url} alt={`Ảnh ${idx + 1}`} className="w-full h-full object-cover" />
                      <button
                        type="button"
                        onClick={() => handleRemoveImage(idx)}
                        className="absolute top-0.5 right-0.5 w-5 h-5 bg-black/70 hover:bg-black text-white rounded-full flex items-center justify-center text-[10px] cursor-pointer"
                        title="Xóa ảnh"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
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
      </div>
    </div>
  );
};
