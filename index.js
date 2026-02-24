require("dotenv").config();
const axios = require("axios");
const cheerio = require("cheerio");
const { OpenAI } = require("openai");

// Khởi tạo OpenAI client nhưng trỏ Base URL sang Groq để dùng miễn phí
const openai = new OpenAI({
  apiKey: process.env.GROQ_API_KEY,
  baseURL: "https://api.groq.com/openai/v1",
});

/**
 * Hàm cào dữ liệu từ một trang báo
 * LƯU Ý: Bạn cần F12 trang báo mục tiêu để sửa đổi class css cho đúng
 */
async function crawlArticle(url) {
  try {
    console.log(`[1] Đang cào dữ liệu từ: ${url}`);
    const { data } = await axios.get(url);
    const $ = cheerio.load(data);

    // TODO: Sửa các selector ('h1', 'article p') cho khớp với trang báo bạn muốn cào
    const title = $("h1").text().trim();

    // Lấy ảnh từ nội dung bài viết (thay vì og:image)
    // Tìm ảnh trong các selector phổ biến của VnExpress
    let imageUrl = null;

    // Thử lấy ảnh từ các selector phổ biến trong nội dung bài viết
    const imageSelectors = [
      "article img", // Ảnh trong thẻ article
      ".container img", // Ảnh trong container
      ".fig-picture img", // VnExpress dùng class này
      ".Main-Content img", // Class phổ biến
      'img[itemprop="contentUrl"]', // Ảnh có itemprop
      "img[data-src]", // Ảnh lazy load
      "img", // Fallback: ảnh bất kỳ
    ];

    for (const selector of imageSelectors) {
      const imgElement = $(selector).first();
      if (imgElement.length > 0) {
        // Thử lấy từ các thuộc tính khác nhau
        imageUrl =
          imgElement.attr("data-src") ||
          imgElement.attr("src") ||
          imgElement.attr("data-original");

        if (imageUrl && imageUrl.startsWith("http")) {
          break; // Tìm thấy URL hợp lệ thì dừng
        }
      }
    }

    console.log(`Ảnh đại diện: ${imageUrl || "Không tìm thấy ảnh"}`);

    // Lấy nguồn bài báo (domain name)
    const urlObj = new URL(url);
    const source = urlObj.hostname.replace("www.", "");
    console.log(`Nguồn: ${source}`);

    // Lấy toàn bộ text trong các thẻ <p> thuộc nội dung bài viết
    const paragraphs = [];
    $("p").each((index, element) => {
      const text = $(element).text().trim();
      if (text) paragraphs.push(text);
    });

    const content = paragraphs.join("\n\n");

    if (!content) {
      throw new Error(
        "Không tìm thấy nội dung! Hãy kiểm tra lại CSS Selector.",
      );
    }

    console.log(`[2] Cào thành công! Tiêu đề: ${title}`);
    return { title, content, imageUrl, source, sourceUrl: url };
  } catch (error) {
    console.error("Lỗi khi cào bài viết:", error.message);
    return null;
  }
}

/**
 * Hàm gọi LLM để xào lại nội dung và trả về JSON
 */
async function rewriteContent(originalContent, systemPrompt) {
  try {
    console.log(`[3] Đang gửi nội dung sang LLM để xào lại...`);
    const completion = await openai.chat.completions.create({
      model: "llama-3.3-70b-versatile", // Thay thành "qwen/qwen3-32b" nếu muốn văn phong bay bổng hơn
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: originalContent },
      ],
      temperature: 0.7,
      response_format: { type: "json_object" }, // Bắt buộc LLM trả về JSON
      // max_tokens: 4000, // Thêm dòng này để đề phòng bài báo quá dài bị cắt cụt đuôi
    });

    const responseText = completion.choices[0].message.content;
    const jsonResponse = JSON.parse(responseText);
    return jsonResponse;
  } catch (error) {
    console.error("Lỗi khi gọi LLM:", error.message);
    return null;
  }
}

/**
 * Luồng chạy chính (Main Flow)
 */
async function runFlow() {
  // 1. URL bài báo bạn muốn cào
  const targetUrl =
    "https://vnexpress.net/tho-oi-cua-tran-thanh-thu-gan-250-ty-dong-dip-tet-5042861.html"; // Thay bằng link thật

  // 2. Prompt chỉ đạo AI - YÊU CẦU TRẢ VỀ JSON
  const myPrompt = `
Bạn là một biên tập viên tiếng Việt chuyên nghiệp. 

NHIỆM VỤ: Viết lại bài báo dưới đây bằng tiếng Việt CHUẨN, KHÔNG SAI NGỮ PHÁP.

CÁC LỖI CẤM KỴ (TUYỆT ĐỐI KHÔNG ĐƯỢC MẮC):
❌ "được yêu thất" → ✅ "được yêu thích"
❌ "kỷ lục vượt ra" → ✅ "phá vỡ kỷ lục"
❌ Sử dụng từ không có nghĩa
❌ Dùng sai thì động từ
❌ Sai chính tả tiếng Việt

YÊU CẦU:
- Phong cách: Trẻ trung, sinh động, hấp dẫn
- Giữ nguyên số liệu, tên riêng
- Kiểm tra kỹ từng câu trước khi trả lời
- Thêm phần ghi nguồn ở cuối bài viết (ví dụ: "Nguồn: vnexpress.net")

QUAN TRỌNG: Trả về kết quả dưới dạng JSON với cấu trúc sau:
{
  "title": "TIÊU ĐỀ IN HOA, HẤP DẪN",
  "content": "Nội dung bài viết đã được viết lại với ngữ pháp hoàn hảo. Ở cuối có ghi rõ nguồn.",
  "summary": "Tóm tắt 2-3 câu",
  "hashtags": ["Tag1", "Tag2", "Tag3"],
  "category": "Danh mục bài viết (ví dụ: Giải trí, Công nghệ, Du lịch...)"
}

Chỉ trả về JSON, không thêm text nào khác.
`;

  // Thực thi
  const article = await crawlArticle(targetUrl);

  if (article) {
    const rewrittenData = await rewriteContent(article.content, myPrompt);

    if (rewrittenData) {
      // Merge dữ liệu từ crawl với dữ liệu từ LLM
      const finalData = {
        ...rewrittenData,
        imageUrl: article.imageUrl,
        source: article.source,
        sourceUrl: article.sourceUrl,
      };

      console.log("\n================ KẾT QUẢ JSON TỪ LLM ================\n");
      console.log(JSON.stringify(finalData, null, 2));
      console.log("\n================================================\n");

      // Object sẵn sàng để lưu vào DB
      console.log("[4] ✅ Dữ liệu đã sẵn sàng để lưu vào database:");
      console.log("- Tiêu đề:", finalData.title);
      console.log("- Danh mục:", finalData.category);
      console.log("- Số hashtags:", finalData.hashtags?.length || 0);
      console.log(
        "- Độ dài nội dung:",
        finalData.content?.length || 0,
        "ký tự",
      );
      console.log("- Ảnh đại diện:", finalData.imageUrl || "Không có");
      console.log("- Nguồn:", finalData.source);
      console.log("- URL gốc:", finalData.sourceUrl);
    }
  }
}

// Chạy ứng dụng
runFlow();
